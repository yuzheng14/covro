import assert from 'node:assert/strict';
import type { ServerResponse } from 'node:http';
import type { ThreadItem } from '../../src/codex/generated/v2/ThreadItem.js';
import type { ThreadItemsListResponse } from '../../src/codex/generated/v2/ThreadItemsListResponse.js';
import type { ThreadReadResponse } from '../../src/codex/generated/v2/ThreadReadResponse.js';
import type { ItemStartedNotification } from '../../src/codex/generated/v2/ItemStartedNotification.js';
import { mapItem } from '../../src/codex/mapping.js';
import { nativeAgentProgress } from '../../src/shared/native-agent-progress.js';
import { verify, finish, answer, until } from './harness.js';

const native = (item: ThreadItem) =>
  item.type === 'collabAgentToolCall' || item.type === 'subAgentActivity';

await verify(async (p) => {
  for (const scenario of [
    'v1-result',
    'v1-error',
    'v2-parallel',
    'v2-error',
    'v1-legacy',
    'v2-legacy',
  ] as const) {
    const v2 = scenario.startsWith('v2');
    const parallel = scenario === 'v2-parallel' || scenario === 'v2-legacy';
    const legacy = scenario.endsWith('legacy');
    const { thread } = await p.thread({
      model: v2 ? 'gpt-6.1-sol' : 'gpt-5.6-luna',
      historyMode: legacy ? 'legacy' : 'paginated',
      config: { 'agents.enabled': true, 'features.multi_agent_v2': false },
    });
    const threadId = thread.id;
    const first = p.requests.length;
    const children = new Map<string, ServerResponse>();
    let step = 0;
    let parent: ServerResponse | undefined;
    p.respond = (res, body) => {
      const last = body.input.at(-1);
      const child = JSON.stringify(last).match(/CHILD_(one|two)/)?.[1];
      if (child) {
        if (scenario.endsWith('error')) {
          res
            .writeHead(400, { 'content-type': 'application/json' })
            .end(JSON.stringify({ error: { message: 'PROBE_FAILURE' } }));
        } else if (parallel) children.set(child, res);
        else finish(res, answer('PROBE_RESULT'));
        return;
      }
      step++;
      const call = (name: string, args: object) =>
        finish(res, {
          type: 'function_call',
          namespace: v2 ? 'collaboration' : 'multi_agent_v1',
          name,
          arguments: JSON.stringify(args),
          call_id: 'call-' + step,
        });
      if (step === 1 || (parallel && step === 2)) {
        const target = step === 1 ? 'one' : 'two';
        return call('spawn_agent', {
          message: 'CHILD_' + target,
          ...(v2 ? { task_name: target, fork_turns: 'none' } : { fork_context: false }),
        });
      }
      if (!v2 && step === 2) {
        const receipt = body.input.find(
          (i) => i.type === 'function_call_output' && i.call_id === 'call-1',
        );
        const { agent_id } = JSON.parse(String(receipt?.output));
        assert(agent_id);
        return call('wait_agent', { targets: [agent_id] });
      }
      if (v2 && !parallel && step === 2) return call('wait_agent', { timeout_ms: 10000 });
      if (parallel && (step === 3 || step === 4)) {
        parent = res;
        return;
      }
      finish(res, answer('PARENT_DONE'));
    };
    const turnId = await p.start(threadId, 'PARENT_INPUT');
    function live() {
      return p.events.flatMap((event) => {
        if (event.method !== 'item/started' && event.method !== 'item/completed') return [];
        const e = event.params as ItemStartedNotification;
        return e.threadId === threadId && e.turnId === turnId && native(e.item) ? [e.item] : [];
      });
    }
    const progress = (items: ThreadItem[]) =>
      nativeAgentProgress({ threadId, id: turnId, items: items.map(mapItem) });
    if (parallel) {
      await until(() => children.size === 2 && !!parent, 'two outstanding child requests');
      await p.thread({ threadId, excludeTurns: true }, 'thread/resume');
      assert.deepEqual(
        progress(live()).map((r) => r.status),
        ['started', 'started'],
      );
      finish(parent!, {
        type: 'function_call',
        namespace: 'collaboration',
        name: 'interrupt_agent',
        arguments: '{"target":"two"}',
        call_id: 'call-3',
      });
      await until(() => step === 4, 'interrupt receipt');
      finish(children.get('one')!, answer('PROBE_RESULT'));
      await until(
        () =>
          live().some(
            (i) =>
              i.type === 'subAgentActivity' && i.kind === 'completed' && i.completedAtMs != null,
          ),
        'agent completion',
      );
      finish(parent!, answer('PARENT_DONE'));
      children.get('two')!.destroy();
    }
    await p.wait(threadId, turnId);
    const realtime = live();
    const rows = progress(realtime);
    const replay = async () => {
      if (legacy) {
        const data = await p.rpc.request<ThreadReadResponse>('thread/read', {
          threadId,
          includeTurns: true,
        });
        return data.thread.turns.find((t) => t.id === turnId)!.items.filter(native);
      }
      const page = await p.rpc.request<ThreadItemsListResponse>('thread/items/list', {
        threadId,
        turnId,
      });
      assert.equal(page.nextCursor, null);
      return page.data
        .filter((e) => e.turnId === turnId)
        .map((e) => e.item)
        .filter(native);
    };
    const saved = await replay();
    await p.connect();
    await p.thread({ threadId, excludeTurns: !legacy }, 'thread/resume');
    const resumed = await replay();
    // Legacy V1 loses calls entirely. Legacy V2 retains activities without timing.
    const expected =
      scenario === 'v1-legacy'
        ? []
        : legacy
          ? rows.map(({ durationMs: _duration, ...rest }) => rest)
          : rows;
    assert.deepEqual(progress(saved), expected);
    assert.deepEqual(progress(resumed), expected);
    assert.deepEqual(progress([...realtime, ...resumed]), rows);
    if (!v2) {
      assert.equal(rows.length, 1);
      assert.equal(progress(realtime.filter((i) => i.id === 'call-1'))[0]?.status, 'pendingInit');
      if (scenario === 'v1-error') assert.match(rows[0]!.error!, /PROBE_FAILURE/);
      else assert.equal(rows[0]?.result, 'PROBE_RESULT');
    } else if (parallel) {
      assert.equal(rows.length, 2);
      assert.equal(rows.find((r) => r.agentPath === '/root/one')?.status, 'completed');
      assert.equal(rows.find((r) => r.agentPath === '/root/two')?.status, 'interrupted');
      assert(rows.every((r) => r.durationMs != null && r.result === undefined));
    } else {
      assert.equal(rows[0]?.status, 'started');
      assert(
        realtime.some(
          (i) => i.type === 'collabAgentToolCall' && i.tool === 'wait' && i.status === 'completed',
        ),
      );
      assert(
        p.requests.slice(first).some((r) => JSON.stringify(r.input).includes('PROBE_FAILURE')),
      );
    }
    console.log(
      JSON.stringify({
        scenario,
        // Keep evidence of tool status vs agent state without printing prompts or internal messages.
        events: realtime.map((i) =>
          i.type === 'collabAgentToolCall'
            ? {
                id: i.id,
                tool: i.tool,
                status: i.status,
                targets: i.receiverThreadIds,
                states: i.agentsStates,
              }
            : i.type === 'subAgentActivity'
              ? {
                  id: i.id,
                  kind: i.kind,
                  agent: i.agentThreadId,
                  start: i.startedAtMs,
                  end: i.completedAtMs,
                }
              : undefined,
        ),
        live: rows,
        replay: progress(saved),
        coldResume: progress(resumed),
      }),
    );
  }
});
