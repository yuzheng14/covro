import assert from 'node:assert/strict';
import type { ThreadStartResponse } from '../../src/codex/generated/v2/ThreadStartResponse.js';
import { verify, until, type ModelRequest } from './harness.js';

// These are inert synthetic markers, never data supplied by users or other agents.
const context = (value: string) => ({
  additionalContext: { session: { kind: 'untrusted', name: 'session', value } },
});
const clear = { additionalContext: {} };
const a1 = 'PROBE_A_REV1';
const a2 = 'PROBE_A_REV2';
const b1 = 'PROBE_B_REV1';

function checkThread(t: ThreadStartResponse) {
  assert.equal(t.approvalPolicy, 'never');
  assert.deepEqual(t.sandbox, { type: 'readOnly', networkAccess: false });
  return t.thread.id;
}
function markers(body: ModelRequest) {
  return body.input.flatMap((item) =>
    (JSON.stringify(item).match(/PROBE_\w+/g) ?? []).map((marker) => ({
      marker,
      source: item.role ?? item.type,
    })),
  );
}

await verify(async (p) => {
  const a = checkThread(await p.thread());
  const b = checkThread(await p.thread());
  assert.notEqual(a, b);
  const compact = async (threadId: string) => {
    const before = p.completed.length;
    await p.rpc.request('thread/compact/start', { threadId });
    const done = () => p.completed.slice(before).find((event) => event.threadId === threadId);
    await until(() => !!done(), 'compaction');
    assert.equal(done()!.turn.status, 'completed');
  };
  async function inspect(
    id: string,
    label: string,
    params: object,
    expected: string[],
    developer = ['PROBE_DEVELOPER'],
  ) {
    const body = await p.turn(id, label, params);
    const seen = markers(body);
    const from = (source: string) => seen.filter((m) => m.source === source).map((m) => m.marker);
    assert.deepEqual(from('developer').sort(), developer.toSorted(), label);
    assert.deepEqual(from('user'), ['PROBE_GLOBAL', 'PROBE_PROJECT'], label);
    assert.deepEqual(from('function_call_output'), expected, label);
    assert.equal(seen.length, 2 + developer.length + expected.length);
    assert(!body.instructions?.includes('PROBE_'));
    assert.deepEqual(body.input.at(-1)?.content, [{ type: 'input_text', text: label }]);
    console.log(JSON.stringify({ label, seen }));
  }
  await inspect(a, 'save-a', context(a1), [a1]);
  await inspect(b, 'save-b', context(b1), [b1]);
  await inspect(a, 'same-a', context(a1), [a1]);
  await inspect(a, 'update-a', context(a2), [a1, a2]);
  // Rejoin like a second writer with an outdated snapshot. No native expected_revision.
  checkThread(await p.thread({ threadId: a, excludeTurns: true }, 'thread/resume'));
  await inspect(a, 'stale-writer', context(a1), [a1, a2, a1]);
  await inspect(a, 'disable-a', clear, [a1, a2, a1]);
  await inspect(a, 'disabled-next-turn', {}, [a1, a2, a1]);
  await inspect(a, 'enable-a', context(a2), [a1, a2, a1, a2]);
  await compact(a);
  await inspect(a, 'compact-active', {}, [a2]);
  await inspect(a, 'clear-a', clear, [a2]);
  const fork = checkThread(await p.thread({ threadId: a }, 'thread/fork'));
  assert.notEqual(fork, a);
  await inspect(fork, 'fork-after-clear', {}, [a2]);
  await p.connect();
  for (const threadId of [a, b]) {
    assert.equal(
      checkThread(await p.thread({ threadId, excludeTurns: true }, 'thread/resume')),
      threadId,
    );
  }
  await inspect(a, 'resume-after-clear', {}, [a2]);
  await inspect(b, 'resume-independent', {}, [b1]);
  await compact(a);
  await inspect(a, 'compact-after-clear', {}, []);
  await inspect(b, 'independent-after-compact', {}, [b1]);

  // Another source already owns context. Replacing the map drops it after compaction.
  const other = checkThread(await p.thread());
  await inspect(
    other,
    'existing-source',
    {
      additionalContext: { editor: { kind: 'untrusted', name: 'editor', value: 'PROBE_EDITOR' } },
    },
    ['PROBE_EDITOR'],
  );
  await inspect(other, 'replace-set', context(a1), ['PROBE_EDITOR', a1]);
  await compact(other);
  await inspect(other, 'remaining-set', {}, [a1]);

  // Negative controls: prove why these fields cannot accept editable session text.
  const dev = checkThread(await p.thread({ developerInstructions: 'PROBE_OVERRIDE' }));
  await inspect(dev, 'developer-override', {}, [], ['PROBE_OVERRIDE']);
  for (const developerInstructions of ['PROBE_NEXT', '']) {
    await p.connect();
    checkThread(
      await p.thread({ threadId: dev, developerInstructions, excludeTurns: true }, 'thread/resume'),
    );
    await inspect(
      dev,
      developerInstructions ? 'developer-change' : 'developer-clear',
      {},
      [],
      ['PROBE_OVERRIDE'],
    );
  }
  const config = checkThread(await p.thread({ config: { instructions: 'PROBE_CONFIG' } }));
  await inspect(config, 'config-instructions', {}, [], ['PROBE_CONFIG', 'PROBE_DEVELOPER']);
  const app = checkThread(await p.thread());
  await inspect(
    app,
    'application-context',
    { additionalContext: { s: { kind: 'application', value: 'PROBE_APP' } } },
    [],
    ['PROBE_APP', 'PROBE_DEVELOPER'],
  );
});
