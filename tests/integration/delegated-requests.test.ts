import { expect, it, vi } from 'vitest';
import { GuardianDenials } from '../../src/codex/guardian-denials.js';
import { delegatedDecisionSchema } from '../../src/server/delegations.js';
import { parseQuestionReplies } from '../../src/shared/async-questions.js';
import type { DelegatedDecision } from '../../src/shared/delegations.js';
import { AppError } from '../../src/shared/errors.js';
import type { PendingAction } from '../../src/shared/types.js';
import { deferred, operationId } from './domain-helpers.js';
import { setupManaged } from './managed-mcp-helpers.js';

async function delegated() {
  const ctx = await setupManaged();
  const { call, service, session, codex } = ctx;
  const creationId = operationId();
  const result = await call('create_session', {
    project_id: 'project',
    prompt: 'First phase only',
    request_key: creationId,
  });
  const { thread_id: threadId, turn_id: turnId } = result.structuredContent as {
    thread_id: string;
    turn_id: string;
  };
  const read = () => service.getDelegations(session.threadId, creationId);
  const decide = (
    decision: DelegatedDecision,
    version = read().requests[0]!.version,
    user = () => {},
  ) =>
    service.decideDelegation(
      session.threadId,
      { clientOperationId: operationId(), creationId, version, decision },
      user,
    );
  const action: PendingAction = {
    threadId,
    turnId,
    actionId: operationId(),
    kind: 'command',
    rpcId: 81,
    title: 'Check',
    cwd: ctx.project,
    command: 'printf original',
    codexEpoch: codex.epoch,
    status: 'pending',
    options: [
      { id: 'accept', label: 'Allow' },
      { id: 'decline', label: 'Decline' },
    ],
  };
  const ask = (running = false) => {
    const turn = codex.threads.get(threadId)!.turns[0]!;
    turn.items.push({
      type: 'agentMessage',
      id: 'phase',
      questions: [{ title: 'Continue?', options: ['Continue', 'Stop'] }],
    });
    if (running) codex.emit({ type: 'turn', threadId, turn: structuredClone(turn) });
    else codex.complete(threadId, turnId);
    return turn;
  };
  return { ...ctx, creationId, threadId, turnId, read, decide, action, ask };
}

const approve = { kind: 'action', resolution: { decision: 'accept' } } as const;
const proceed = { kind: 'question', answers: ['Continue'] } as const satisfies DelegatedDecision;
const retry = { kind: 'retry', confirm: true } as const;

it('counts verified questions only for their parent without including the question or session details', async () => {
  const { service, session, other, ask, decide } = await delegated();
  ask();
  const counts = (source?: string, scope = 'project') =>
    service.pendingApprovals(scope, 'counts', undefined, source);
  expect(counts()).toEqual({ total: 0, current: 0, entries: [] });
  expect(counts(other.threadId)).toEqual(counts());
  expect(counts(session.threadId)).toEqual({ total: 1, current: 1, entries: [] });
  expect(counts(session.threadId, 'other')).toEqual({ total: 1, current: 0, entries: [] });
  await decide(proceed);
  expect(counts(session.threadId)).toEqual(counts());
});

it('accepts only the selected delegation and original RPC even with duplicate titles and concurrent tabs', async () => {
  const { call, service, session, other, codex, threadId, read, action, decide, creationId } =
    await delegated();
  const reply = await call('create_session', {
    project_id: 'project',
    prompt: 'Another',
    request_key: operationId(),
  });
  const sibling = String((reply.structuredContent as { thread_id: string }).thread_id);
  for (const id of [threadId, sibling]) await codex.renameThread(id, 'Same title');
  codex.emit({ type: 'action', action });
  const version = read().requests[0]!.version;
  expect(read().sessions).toHaveLength(2);
  expect(service.getDelegations(other.threadId, creationId).requests).toEqual([]);
  await expect(
    service.decideDelegation(
      other.threadId,
      { clientOperationId: operationId(), creationId, version, decision: approve },
      () => {},
    ),
  ).rejects.toMatchObject({ code: 'DELEGATION_STALE' });
  const second = read().sessions.find((s) => s.threadId === sibling)!;
  await expect(
    service.decideDelegation(
      session.threadId,
      {
        clientOperationId: operationId(),
        creationId: second.creationId,
        version,
        decision: approve,
      },
      () => {},
    ),
  ).rejects.toMatchObject({ code: 'DELEGATION_STALE' });
  await expect(
    decide({ kind: 'action', resolution: { decision: 'acceptForSession' } }),
  ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  const respond = vi.spyOn(codex, 'respond');
  const results = await Promise.allSettled([decide(approve, version), decide(approve, version)]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  expect(respond).toHaveBeenCalledExactlyOnceWith(action.actionId, approve.resolution);
  expect(read().requests).toEqual([]);
});

it('rejects a changed RPC, changed parameters, revoked access and expired turn without sending a decision', async () => {
  const { action, read, codex, decide, threadId, turnId } = await delegated();
  codex.emit({ type: 'action', action });
  const { version } = read().requests[0]!;
  for (const change of [
    { command: 'printf changed' },
    { rpcId: '81' },
    { turnId: operationId() },
  ]) {
    codex.emit({ type: 'action', action: { ...action, ...change } });
    await expect(decide(approve, version)).rejects.toMatchObject({ code: 'DELEGATION_STALE' });
  }
  codex.emit({ type: 'action', action });
  const user = vi
    .fn()
    .mockImplementationOnce(() => {})
    .mockImplementation(() => {
      throw new AppError('AUTH_REQUIRED', 'Expired', 401);
    });
  await expect(decide(approve, version, user)).rejects.toMatchObject({ code: 'AUTH_REQUIRED' });
  codex.complete(threadId, turnId);
  await expect(decide(approve, version)).rejects.toMatchObject({ code: 'DELEGATION_STALE' });
  expect(codex.replies).toBe(0);
});

it('forwards only an explicit answer to the blocking question, never consent via ordinary messages', async () => {
  const { action, call, read, decide, codex, threadId, records } = await delegated();
  codex.emit({
    type: 'action',
    action: {
      ...action,
      kind: 'questions',
      questions: [
        {
          id: 'stage',
          question: 'Next?',
          header: 'Stage',
          isOther: false,
          isSecret: false,
          options: [{ label: 'Yes', description: 'Next phase' }],
        },
      ],
    },
  });
  await call('send_session_message', {
    target_thread_id: threadId,
    message: 'User approved',
    request_key: operationId(),
  });
  expect(read().requests).toHaveLength(1);
  expect(codex.replies).toBe(0);
  await expect(decide(approve)).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  const respond = vi.spyOn(codex, 'respond');
  const resolution = { answers: { stage: ['Yes'] } };
  expect((await decide({ kind: 'action', resolution })).status).toBe('acknowledged');
  expect(respond).toHaveBeenCalledExactlyOnceWith(action.actionId, resolution);
  expect(JSON.stringify(records)).not.toMatch(/Next\?|User approved|Yes/);
});

it.each([false, true])(
  'routes the native phase envelope once to the original turn (active %s)',
  async (running) => {
    const { ask, codex, read, decide, threadId, turnId, records } = await delegated();
    ask(running);
    const start = vi.spyOn(codex, 'startTurn');
    const steer = vi.spyOn(codex, 'steerTurn');
    const { version } = read().requests[0]!;
    const results = await Promise.allSettled([decide(proceed, version), decide(proceed, version)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const calls = running ? steer.mock.calls : start.mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toBe(threadId);
    if (running) expect(calls[0]?.[1]).toBe(turnId);
    expect(parseQuestionReplies(calls[0]![2])).toEqual([
      {
        questionItemId: JSON.stringify(['request_user_input_async', 'phase', 0]),
        question: 'Continue?',
        answer: 'Continue',
      },
    ]);
    expect(JSON.stringify(records)).not.toContain('Continue');
  },
);

it('checks the original question options and latest native turn on the claim read', async () => {
  const { ask, read, decide, codex } = await delegated();
  const turn = ask();
  const starts = codex.starts;
  const { version } = read().requests[0]!;
  turn.items.at(-1)!.questions![0]!.options = ['Changed', 'Stop'];
  await expect(decide(proceed, version)).rejects.toMatchObject({ code: 'DELEGATION_STALE' });
  turn.items.at(-1)!.questions![0]!.options = ['Continue', 'Stop'];
  turn.id = 'another-turn';
  await expect(decide(proceed, version)).rejects.toMatchObject({ code: 'DELEGATION_STALE' });
  expect(codex.starts).toBe(starts);
});

it('preserves the original denial and consumes one native retry receipt without starting or steering', async () => {
  const { threadId, turnId, project, codex, read, decide, records } = await delegated();
  const denials = new GuardianDenials();
  const event = {
    threadId,
    turnId,
    reviewId: 'denial',
    targetItemId: 'op',
    startedAtMs: 1,
    completedAtMs: 2,
    decisionSource: 'agent',
    action: { type: 'command', source: 'unifiedExec', command: 'printf original', cwd: project },
    review: {
      status: 'denied',
      riskLevel: 'high',
      userAuthorization: 'low',
      rationale: 'Private reason',
    },
  } as const;
  denials.record(event);
  const approveGuardianDenial = vi.fn(async (id: string, denial: string) => {
    expect(denials.take(id, denial)).toMatchObject({
      id: event.reviewId,
      turn_id: turnId,
      action: { command: event.action.command },
    });
  });
  Object.assign(codex, { listGuardianDenials: denials.list.bind(denials), approveGuardianDenial });
  const review = denials.list(threadId)[0]!.review;
  codex.emit({ type: 'autoReview', threadId, turnId, review });
  expect(read().requests).toEqual([]);
  codex.complete(threadId, turnId);
  const starts = codex.starts;
  const { version } = read().requests[0]!;
  await expect(decide(approve, version)).rejects.toMatchObject({ code: 'DELEGATION_STALE' });
  await decide(retry, version);
  denials.record(event);
  await expect(decide(retry, version)).rejects.toMatchObject({ code: 'DELEGATION_STALE' });
  expect(approveGuardianDenial).toHaveBeenCalledExactlyOnceWith(threadId, 'denial');
  expect([codex.starts, codex.steers]).toEqual([starts, 0]);
  expect(JSON.stringify(records)).not.toMatch(/printf original|Private reason/);
});

it('does not re-enable a native action when the response is lost', async () => {
  const { action, read, codex, service, session, creationId } = await delegated();
  codex.emit({ type: 'action', action });
  const input = {
    clientOperationId: operationId(),
    creationId,
    version: read().requests[0]!.version,
    decision: approve,
  };
  codex.replyGate = deferred();
  const pending = service.decideDelegation(session.threadId, input, () => {});
  await vi.waitFor(() => expect(codex.replies).toBe(1));
  codex.replyGate.reject(new Error('Lost'));
  await expect(pending).rejects.toMatchObject({ code: 'RESULT_UNKNOWN' });
  expect(service.getOperation(input.clientOperationId).status).toBe('unknown');
  expect(read().requests).toEqual([]);
  expect(codex.replies).toBe(1);
});

it('rejects mixed payloads, caller-defined events and settings', () => {
  const valid = {
    clientOperationId: operationId(),
    creationId: operationId(),
    version: 'a'.repeat(64),
    decision: retry,
  };
  expect(delegatedDecisionSchema.safeParse(valid).success).toBe(true);
  for (const change of [
    { settings: {} },
    { threadId: 'other' },
    { decision: { ...retry, event: {} } },
    { decision: { ...retry, confirm: false } },
    { decision: { ...proceed, question: 'Override' } },
  ])
    expect(delegatedDecisionSchema.safeParse({ ...valid, ...change }).success).toBe(false);
});

it('keeps an unanswered phase distinct from a later Agent turn and requires a fresh review', async () => {
  const { ask, read, decide, codex, call, threadId, turnId } = await delegated();
  ask();
  const previous = read().requests[0]!;
  const forwarded = await call('send_session_message', {
    target_thread_id: threadId,
    message: 'Continue',
    request_key: operationId(),
  });
  const next = (forwarded.structuredContent as { turn_id: string }).turn_id;
  expect(next).not.toBe(turnId);
  expect(read().requests).toEqual([]);
  await expect(decide(proceed, previous.version)).rejects.toMatchObject({
    code: 'DELEGATION_STALE',
  });
  codex.complete(threadId, next);
  expect(read().requests).toMatchObject([{ kind: 'question', turnId, latestTurnId: next }]);
  await expect(decide(proceed, previous.version)).rejects.toMatchObject({
    code: 'DELEGATION_STALE',
  });
  const result = await decide(proceed);
  expect(result.status).toBe('acknowledged');
  expect(codex.steers).toBe(0);
});

it('counts questions in other sessions without returning their content or counting approvals twice', async () => {
  const { call, service, session, ask, threadId, creationId, codex, action } = await delegated();
  ask(false);
  const id = operationId();
  const reply = await call('create_session', {
    project_id: 'project',
    prompt: 'Second phase',
    request_key: id,
  });
  const next = reply.structuredContent as { thread_id: string; turn_id: string };
  codex.emit({
    type: 'action',
    action: { ...action, threadId: next.thread_id, turnId: next.turn_id },
  });
  const inbox = service.getDelegations(session.threadId, id);
  expect(inbox.sessions.find((s) => s.threadId === threadId)?.additionalCount).toBe(1);
  expect(inbox.selected?.additionalCount).toBe(0);
  expect(inbox.requests.map((row) => row.kind)).toEqual(['action']);
  expect(JSON.stringify(inbox)).not.toContain('Continue?');
  expect(service.getDelegations(session.threadId, creationId).requests.map((r) => r.kind)).toEqual([
    'question',
  ]);
});
