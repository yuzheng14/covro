import { useEffect, useRef, useState } from 'react';
import type {
  DelegatedDecision,
  DelegatedRequest,
  DelegationInbox,
  SubmitDelegatedDecision,
} from '../../shared/delegations';
import type { Operation } from '../../shared/types';
import { api, HttpError, request } from '../lib/api';

// Browser recovery keeps identities only. Never persist or replay the decision body.
interface Receipt {
  id: string;
  creationId: string;
  version: string;
  kind: string;
  target: string;
}

function restore(key: string): Receipt | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null') as Receipt | null;
    if (
      value &&
      [value.id, value.creationId, value.version, value.kind, value.target].every(
        (field) => typeof field === 'string',
      )
    )
      return value;
  } catch {
    // Storage may be unavailable. Gateway claims still arbitrate submissions.
  }
}

function matches(receipt: Receipt, operation: Operation) {
  return (
    receipt.id === operation.clientOperationId &&
    receipt.kind === operation.kind &&
    receipt.target === operation.target
  );
}

type Feedback = 'stale' | 'submit_failed' | 'uncertain' | 'submitted' | 'retryRecorded';

export function useDelegation(source: string | undefined, connected: boolean, refresh: number) {
  const path = '/api/threads/' + encodeURIComponent(source ?? '') + '/delegations';
  const key = 'covro.delegation.' + source;
  const [initial] = useState(() => (source ? restore(key) : undefined));
  const pending = useRef(initial);
  const selected = useRef(initial?.creationId);
  const [inbox, setInbox] = useState<DelegationInbox>();
  const [failed, setFailed] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const [revision, update] = useState(0);
  const [busy, setBusy] = useState(false);
  const retired = useRef(new Set<string>());

  function remember(receipt?: Receipt) {
    pending.current = receipt;
    try {
      if (receipt) sessionStorage.setItem(key, JSON.stringify(receipt));
      else sessionStorage.removeItem(key);
    } catch {
      // The in-memory claim remains in force.
    }
  }

  function reconcile(receipt: Receipt, operation: Operation) {
    if (
      !matches(receipt, operation) ||
      (operation.status !== 'acknowledged' && operation.status !== 'failed')
    ) {
      setFeedback('uncertain');
      return;
    }
    remember();
    if (operation.status === 'failed') {
      setFeedback('submit_failed');
    } else {
      retired.current.add(receipt.version);
      setInbox(
        (current) =>
          current && {
            ...current,
            requests: current.requests.filter((row) => row.version !== receipt.version),
          },
      );
      setFeedback(receipt.kind === 'guardian.approve' ? 'retryRecorded' : 'submitted');
    }
  }

  useEffect(() => {
    if (!connected || !source) {
      setInbox(undefined);
      return;
    }
    if (busy) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const signal = () => AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    const read = async () => {
      try {
        const receipt = pending.current;
        if (receipt) {
          try {
            const operation = await api.operation(receipt.id, signal());
            if (controller.signal.aborted) return;
            reconcile(receipt, operation);
          } catch {
            if (controller.signal.aborted) return;
            setFeedback('uncertain');
          }
        }
        const suffix = selected.current
          ? '?creationId=' + encodeURIComponent(selected.current)
          : '';
        const fresh = await request<DelegationInbox>(path + suffix, undefined, signal());
        if (controller.signal.aborted) return;
        if (selected.current && fresh.selected?.creationId !== selected.current) {
          fresh.requests = [];
          fresh.selected = undefined;
          fresh.unverified = true;
        }
        selected.current ??= fresh.selected?.creationId;
        fresh.requests = fresh.requests.filter((item) => !retired.current.has(item.version));
        setInbox(fresh);
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) {
          setInbox(undefined);
          setFailed(true);
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(read, pending.current ? 5000 : 10000);
      }
    };
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [source, path, connected, refresh, revision, busy]);

  function select(id: string) {
    if (pending.current || busy) return;
    selected.current = id;
    setFeedback(undefined);
    update((n) => n + 1);
  }

  async function submit(row: DelegatedRequest, decision: DelegatedDecision) {
    const session = inbox?.selected;
    if (
      !connected ||
      !session ||
      busy ||
      pending.current ||
      retired.current.has(row.version) ||
      session.creationId !== selected.current
    )
      return false;
    const receipt: Receipt = {
      id: crypto.randomUUID(),
      creationId: session.creationId,
      version: row.version,
      kind:
        row.kind === 'action'
          ? 'action.resolve'
          : row.kind === 'retry'
            ? 'guardian.approve'
            : row.active
              ? 'turn.steer'
              : 'turn.start',
      target: row.kind === 'action' ? row.action.actionId : session.threadId,
    };
    remember(receipt);
    setBusy(true);
    setFeedback(undefined);
    try {
      const body: SubmitDelegatedDecision = {
        clientOperationId: receipt.id,
        creationId: session.creationId,
        version: row.version,
        decision,
      };
      const operation = await request<Operation>(path, body);
      reconcile(receipt, operation);
      return matches(receipt, operation) && operation.status === 'acknowledged';
    } catch (error) {
      if (
        error instanceof HttpError &&
        error.status < 500 &&
        error.problem.code !== 'RESULT_UNKNOWN'
      ) {
        remember();
        // Do not re-enable a stale card while waiting for a fresh list.
        if (error.status === 409)
          setInbox((previous) => previous && { ...previous, requests: [], unverified: true });
        setFeedback(error.status === 409 ? 'stale' : 'submit_failed');
      } else setFeedback('uncertain');
      return false;
    } finally {
      setBusy(false);
      update((n) => n + 1);
    }
  }
  return {
    inbox,
    failed,
    feedback,
    busy,
    blocked:
      busy ||
      !!pending.current ||
      (!!inbox?.selected && inbox.selected.creationId !== selected.current),
    select,
    submit,
  };
}
