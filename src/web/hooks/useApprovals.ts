import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ApprovalReference,
  ApprovalSnapshot,
  ApprovalView,
  ThreadSummary,
} from '../../shared/types';
import { matchesApproval } from '../lib/approval-reference';
import { api, HttpError } from '../lib/api';

/** A summary invalidates the snapshot. It never supplies rows or establishes a total. */
export function useApprovals(
  scope: string,
  epoch: string | undefined,
  report: (error: unknown) => void,
) {
  const [view, setView] = useState<
    ApprovalView | { reference: ApprovalReference; leader: string; scope: string }
  >('counts');
  const [state, setState] = useState<{
    key: string;
    snapshot?: ApprovalSnapshot;
    failed?: boolean;
  }>();
  const key = JSON.stringify([scope, epoch, view]);
  const invalidate = useRef<(summary?: ThreadSummary) => void>(undefined);
  const refresh = useCallback((summary?: ThreadSummary) => invalidate.current?.(summary), []);
  useEffect(() => {
    setState(undefined);
    if (!epoch || !scope) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let reading = false;
    let queued = false;
    let total: number | undefined;
    const read = async () => {
      clearTimeout(timer);
      if (reading) {
        queued = true;
        return;
      }
      reading = true;
      try {
        const snapshot = await api.approvals(
          scope,
          typeof view === 'string' ? view : 'all',
          AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
          typeof view === 'string' ? undefined : view.reference.actionId,
        );
        if (controller.signal.aborted) return;
        if (typeof view !== 'string') {
          // Even an old or out-of-order server must not substitute a sibling RPC.
          snapshot.entries = snapshot.entries.filter((entry) =>
            matchesApproval(view.reference, entry),
          );
        }
        total = snapshot.total;
        setState({ key, snapshot });
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof HttpError && error.authenticationRequired) report(error);
        total = undefined;
        setState({ key, failed: true });
      } finally {
        reading = false;
        if (!controller.signal.aborted) {
          // Recover a missed overview event without overlapping reads or polling every token.
          timer = setTimeout(read, queued ? 80 : view === 'counts' ? 30_000 : 10_000);
          queued = false;
        }
      }
    };
    invalidate.current = (summary) => {
      if (summary && !summary.pendingApprovalCount && total === 0 && !reading) return;
      void read();
    };
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
      invalidate.current = undefined;
    };
  }, [scope, epoch, view, key, report]);

  return {
    view,
    setView,
    refresh,
    snapshot: state?.key === key ? state.snapshot : undefined,
    failed: state?.key === key && state.failed,
  };
}
