import { useRef, useState, type KeyboardEvent } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { t } from '../i18n';
import { defaults, mac, saveShortcuts, useShortcuts } from '../hooks/useShortcuts';
import { usesMobileInput } from '../lib/mobile-input';
import {
  shortcutActions,
  shortcutFromEvent,
  shortcutLabel,
  shortcutProblem,
  type ShortcutAction,
} from '../lib/shortcuts';
import { Button } from './ui/button';
import './shortcut-settings.css';

function actionName(action: ShortcutAction) {
  return action === 'newSession' ? t('sidebar:new_session') : t('settings:shortcut_answer');
}

type Problem = NonNullable<ReturnType<typeof shortcutProblem>>;
function explanation(problem: Problem) {
  switch (problem) {
    case 'composer':
      return t('settings:shortcut_composer');
    case 'reserved':
      return t('settings:shortcut_reserved');
    case 'unsupported':
      return t('settings:shortcut_unsupported', { modifier: mac ? '⌘ / ⌃' : 'Ctrl' });
    default:
      return t('settings:shortcut_conflict', { action: actionName(problem) });
  }
}

export function ShortcutSettings() {
  const { bindings, saved } = useShortcuts();
  const mobile = usesMobileInput(navigator);
  const [recording, setRecording] = useState<ShortcutAction>();
  const [error, setError] = useState<{
    action: ShortcutAction;
    problem: Problem;
    attempted?: string;
  }>();
  const composing = useRef(false);
  const endedAt = useRef(-Infinity);

  function stop() {
    setRecording(undefined);
    setError(undefined);
    composing.current = false;
    endedAt.current = -Infinity;
  }

  function change(action: ShortcutAction, value: string | null) {
    const problem = value === null ? undefined : shortcutProblem(action, value, mac, bindings);
    if (problem) {
      setError({
        action,
        problem,
        attempted: value && problem !== 'unsupported' ? shortcutLabel(value, mac) : undefined,
      });
      return;
    }
    stop();
    saveShortcuts({ ...bindings, [action]: value });
  }

  function record(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.defaultPrevented) return;
    // Holding Enter after a successful recording must not activate the button again.
    if (event.repeat && event.key === 'Enter') return event.preventDefault();
    if (!recording) return;
    if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      stop();
      return;
    }
    event.stopPropagation();
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (event.repeat || performance.now() - endedAt.current < 100) return;
    if (event.key === 'Escape') return stop();
    if (['Control', 'Meta', 'Shift', 'Alt'].includes(event.key)) return;
    if (
      event.getModifierState('AltGraph') ||
      event.key === 'AltGraph' ||
      event.key === 'Dead' ||
      event.key === 'Process'
    ) {
      setError({ action: recording, problem: 'reserved' });
      return;
    }
    change(recording, shortcutFromEvent(event.nativeEvent));
  }

  return (
    <section className="settings-section shortcut-settings" aria-labelledby="shortcut-title">
      <div className="shortcut-heading">
        <h4 id="shortcut-title">{t('settings:shortcuts')}</h4>
        <Button
          variant="ghost"
          size="sm"
          disabled={shortcutActions.every((action) => bindings[action] === defaults[action])}
          onClick={() => {
            stop();
            saveShortcuts(defaults);
          }}
        >
          {t('settings:shortcut_reset_all')}
        </Button>
      </div>
      {shortcutActions.map((action) => {
        const name = actionName(action);
        const binding = bindings[action];
        const active = recording === action;
        const problem = error?.action === action;
        const clear = t('settings:shortcut_clear', { action: name });
        const reset = t('settings:shortcut_reset', { action: name });
        const label = binding ? shortcutLabel(binding, mac) : t('settings:shortcut_none');
        return (
          <div className="shortcut-row" key={action}>
            <span>{action === 'sendAnswer' ? t('workspace:send_answer') : name}</span>
            {mobile && action === 'sendAnswer' ? (
              <span className="shortcut-mobile">{t('settings:shortcut_mobile')}</span>
            ) : (
              <>
                <Button
                  className="shortcut-record"
                  variant="secondary"
                  size="sm"
                  aria-label={t('settings:shortcut_record', { action: name, binding: label })}
                  aria-pressed={active}
                  aria-describedby={active || problem ? 'shortcut-hint' : undefined}
                  onClick={(event) => {
                    event.currentTarget.focus();
                    stop();
                    if (!active) setRecording(action);
                  }}
                  onBlur={stop}
                  onCompositionStart={() => {
                    composing.current = true;
                  }}
                  onCompositionEnd={() => {
                    composing.current = false;
                    endedAt.current = performance.now();
                  }}
                  onKeyDown={record}
                >
                  <kbd>{active ? t('settings:shortcut_listening') : label}</kbd>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={clear}
                  title={clear}
                  disabled={!binding}
                  onClick={() => change(action, null)}
                >
                  <X size={15} aria-hidden />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={reset}
                  title={reset}
                  disabled={binding === defaults[action]}
                  onClick={() => change(action, defaults[action])}
                >
                  <RotateCcw size={15} aria-hidden />
                </Button>
              </>
            )}
          </div>
        );
      })}
      {(recording || error) && (
        <div id="shortcut-hint" role={error ? 'alert' : 'status'}>
          {error?.attempted && <strong>{error.attempted} · </strong>}
          {error ? explanation(error.problem) : t('settings:shortcut_listen_hint')}
        </div>
      )}
      {!saved && <div role="alert">{t('settings:shortcut_unsaved')}</div>}
    </section>
  );
}
