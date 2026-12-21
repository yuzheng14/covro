import { errorMessage } from '../lib/error-message';
import { message } from '../i18n/messages';
import { t } from '../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  SHELL_HISTORY_LIMIT,
  shellActive,
  shellKey,
  type ShellCommand,
  type ShellSnapshot,
  type ShellTarget,
} from '../../shared/shell';
import type { Operation } from '../../shared/types';
import { HttpError, request } from '../lib/api';

interface Submission {
  id: string;
  target: ShellTarget;
  command: string;
}
interface ShellState {
  pending?: Submission;
  submitting?: boolean;
  interrupting?: string;
  error?: string;
}

function shellPath(target: ShellTarget) {
  return target.projectId === null
    ? `/api/threads/${encodeURIComponent(target.threadId)}/shell`
    : `/api/projects/${encodeURIComponent(target.projectId)}/shell`;
}

/** HTTP polling shares the gateway's authentication and Origin checks. */
export function useShell(visible: boolean, target?: ShellTarget) {
  const [commands, setCommands] = useState<ShellCommand[]>([]);
  const [connected, setConnected] = useState(false);
  const [states, setStates] = useState<Record<string, ShellState>>({});
  const key = target ? shellKey(target) : '';
  const { error, pending, submitting, interrupting } = states[key] ?? {};
  const update = useCallback((owner: string, state: ShellState) => {
    setStates((current) => ({ ...current, [owner]: { ...current[owner], ...state } }));
  }, []);
  const cursor = useRef<{ epoch?: string; revision: number }>({ revision: 0 });
  const reconcile = useRef<Submission[]>([]);
  reconcile.current = Object.values(states).flatMap((state) =>
    state.pending && !state.submitting ? [state.pending] : [],
  );
  const pollDelay = useRef(5000);
  pollDelay.current =
    visible || commands.some(shellActive) || reconcile.current.length ? 500 : 5000;
  const merge = useCallback((incoming: ShellCommand[], reset = false) => {
    setCommands((previous) => {
      const entries = new Map(
        previous.map((entry) => [
          entry.id,
          reset && shellActive(entry)
            ? {
                ...entry,
                status: 'unknown' as const,
                error: t('shell:the_service_restarted_execution_state_cannot_be_restored'),
              }
            : entry,
        ]),
      );
      for (const entry of incoming) {
        const existing = entries.get(entry.id);
        if (!existing || reset || existing.revision < entry.revision) entries.set(entry.id, entry);
      }
      // Keep controls for long-running commands when other workspaces fill the history.
      const recent = [...entries.values()].sort((a, b) => b.startedAt - a.startedAt);
      let remaining = SHELL_HISTORY_LIMIT - recent.filter(shellActive).length;
      return recent.filter((entry) => shellActive(entry) || remaining-- > 0);
    });
  }, []);
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const current = cursor.current;
      const checking = reconcile.current;
      const query = new URLSearchParams({
        after: String(current.revision),
        ...(current.epoch ? { epoch: current.epoch } : {}),
      });
      const snapshot = await request<ShellSnapshot>(
        `/api/shell?${query}`,
        undefined,
        signal ?? AbortSignal.timeout(5000),
      );
      if (signal?.aborted || current !== cursor.current) return;
      const reset = Boolean(current.epoch && current.epoch !== snapshot.epoch);
      if (snapshot.commands.length || reset) merge(snapshot.commands, reset);
      cursor.current = { epoch: snapshot.epoch, revision: snapshot.revision };
      setConnected(true);
      for (const submission of checking) {
        const owner = shellKey(submission.target);
        const finish = (error?: string) =>
          setStates((states) =>
            states[owner]?.pending === submission && !states[owner]?.submitting
              ? { ...states, [owner]: { error } }
              : states,
          );
        if (snapshot.commands.some((entry) => entry.id === submission.id)) {
          finish();
          continue;
        }
        let op: Operation;
        try {
          op = await request<Operation>(`/api/operations/${submission.id}`, undefined, signal);
        } catch {
          continue;
        }
        if (signal?.aborted) return;
        if (op.status === 'acknowledged') {
          const run = (op.result as { shellCommand?: ShellCommand })?.shellCommand;
          if (run && shellKey(run) === owner) {
            // A durable receipt can outlive the in-memory output. Never resend it.
            merge([
              {
                ...run,
                status: 'unknown',
                error: t('shell:execution_was_submitted_but_its_record_expired_or'),
              },
            ]);
          }
          finish();
        } else if (op.status === 'failed') {
          finish(op.error ? errorMessage(op.error) : message('shell:command_could_not_start'));
        }
      }
    },
    [merge],
  );
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        await refresh(AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]));
      } catch {
        if (!controller.signal.aborted) setConnected(false);
      }
      if (!controller.signal.aborted)
        timer = setTimeout(() => {
          void poll();
        }, pollDelay.current);
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [refresh, visible]);
  const submit = async (submission: Submission, retry = false) => {
    const owner = shellKey(submission.target);
    const epoch = cursor.current.epoch;
    const verify = (error?: string) => {
      // Polling may have consumed the revision before the receipt was lost.
      // Request a full snapshot once, then resume incremental polling.
      cursor.current = { epoch: cursor.current.epoch, revision: 0 };
      update(owner, { pending: submission, error });
    };
    update(owner, { submitting: true, error: undefined });
    try {
      const op = await request<Operation>(shellPath(submission.target), {
        clientOperationId: submission.id,
        command: submission.command,
      });
      if (op.status === 'acknowledged') {
        // Only a fresh receipt can establish a running state. After a retry or
        // restart, reconcile against the gateway's live snapshot first.
        if (retry || epoch !== cursor.current.epoch) verify();
        else merge([(op.result as { shellCommand: ShellCommand }).shellCommand]);
        return true;
      }
      if (op.status === 'failed') {
        update(owner, {
          pending: undefined,
          error: op.error ? errorMessage(op.error) : message('shell:command_could_not_start'),
        });
        return false;
      }
      verify();
    } catch (failure) {
      if (failure instanceof HttpError && failure.status >= 400 && failure.status < 500) {
        update(owner, {
          error:
            submission.target.projectId === null && failure.problem.code === 'PROJECT_OWNERSHIP'
              ? message('errors:WORKSPACE_UNAVAILABLE')
              : errorMessage(failure.problem),
        });
        return false;
      }
      // A lost response is not evidence that the command did not start.
      verify(message('shell:submission_is_unconfirmed_and_being_checked_do_not'));
    } finally {
      update(owner, { submitting: false });
    }
    return false;
  };
  const execute = async (command: string) => {
    if (!target || pending || submitting) return false;
    return submit({ id: crypto.randomUUID(), target, command });
  };
  const retry = async () => {
    if (pending && !submitting) await submit(pending, true);
  };
  const interrupt = async (id: string) => {
    update(key, { interrupting: id, error: undefined });
    try {
      const op = await request<Operation>(`/api/shell/${encodeURIComponent(id)}/interrupt`, {
        clientOperationId: crypto.randomUUID(),
      });
      if (op.status !== 'acknowledged')
        update(key, {
          error: op.error
            ? errorMessage(op.error)
            : message('shell:interrupt_result_is_unconfirmed_refresh_and_check'),
        });
      await refresh();
    } catch (failure) {
      update(key, {
        error:
          failure instanceof Error
            ? failure.message
            : message('shell:interrupt_failed_please_retry'),
      });
    } finally {
      update(key, { interrupting: undefined });
    }
  };
  return {
    commands,
    connected,
    error,
    pending,
    submitting,
    interrupting,
    execute,
    interrupt,
    retry,
  };
}
