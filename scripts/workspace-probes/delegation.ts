import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import type { ThreadStartResponse } from '../../src/codex/generated/v2/ThreadStartResponse.js';
import { verify, answer, finish, type ModelRequest } from './harness.js';

const fixture = fileURLToPath(new URL('../../tests/fixtures/reload-mcp.mjs', import.meta.url));
const mcp = (marker: string) => ({
  mcp_servers: { fixture: { command: process.execPath, args: [fixture, marker] } },
});
const off = { 'agents.enabled': false, 'features.multi_agent_v2': false };
const v1 = ['close_agent', 'resume_agent', 'send_input', 'spawn_agent', 'wait_agent'];
const v2 = [
  'followup_task',
  'interrupt_agent',
  'list_agents',
  'send_message',
  'spawn_agent',
  'wait_agent',
];
type Preference = 'prefer-native' | 'prefer-mcp';
type Generation = 'v1' | 'v2';

function declared(body: ModelRequest) {
  // Old declarations can survive in history after a cold resume. Record them separately.
  const tools = [
    ...(body.tools ?? []),
    ...body.input.flatMap((i) => (i.type === 'additional_tools' ? (i.tools ?? []) : [])),
  ];
  return tools.flatMap((t) =>
    t.name === 'collaboration' ? (t.tools?.map((tool) => tool.name) ?? []) : [],
  );
}
function deferred(body: ModelRequest, callId: string) {
  const output = body.input.find(
    (i) => i.type === 'custom_tool_call_output' && i.call_id === callId,
  )?.output;
  assert(Array.isArray(output));
  const line = output.find((part) => typeof part.text === 'string' && part.text.startsWith('['));
  assert(line);
  return JSON.parse(line.text) as string[];
}

await verify(async (p) => {
  let seq = 0;
  async function sample(
    t: ThreadStartResponse,
    label: string,
    generation: Generation,
    enabled: boolean,
    options: {
      preference?: Preference;
      history?: Preference;
      fixture?: boolean;
      historyTools?: boolean;
    } = {},
  ) {
    const { id } = t.thread;
    assert.equal(t.approvalPolicy, 'never');
    assert.deepEqual(t.sandbox, { type: 'readOnly', networkAccess: false });
    const key = ++seq;
    const listId = 'list-' + key;
    const spawnId = 'spawn-' + key;
    const namespace = generation === 'v1' ? 'multi_agent_v1' : 'collaboration';
    const requests: ModelRequest[] = [];
    const childMarker = 'SYNTHETIC_CHILD_' + key;
    let childRequests = 0;
    p.respond = (res, body) => {
      const last = JSON.stringify(body.input.at(-1));
      if (last.includes('SYNTHETIC_CHILD_')) {
        if (last.includes(childMarker)) childRequests++;
        return finish(res, answer('CHILD_DONE'));
      }
      requests.push(body);
      if (requests.length === 1)
        return finish(res, {
          type: 'custom_tool_call',
          namespace: 'functions',
          name: 'exec',
          input: 'text(ALL_TOOLS.map(t => t.name))',
          call_id: listId,
        });
      if (requests.length === 2)
        return finish(res, {
          type: 'function_call',
          namespace,
          name: 'spawn_agent',
          call_id: spawnId,
          arguments: JSON.stringify({
            message: childMarker,
            ...(generation === 'v2'
              ? { task_name: 'task' + key, fork_turns: 'none' }
              : { fork_context: false }),
          }),
        });
      finish(res, answer('PARENT_DONE'));
    };
    const turnId = await p.start(
      id,
      label,
      options.preference
        ? {
            additionalContext: {
              preference: { kind: 'untrusted', name: 'delegation', value: options.preference },
            },
          }
        : {},
    );
    await p.wait(id, turnId);
    assert.equal(requests.length, 3, label);
    const first = requests[0]!;
    const markers = first.input
      .filter((i) => i.type === 'function_call_output')
      .flatMap((i) => JSON.stringify(i.output).match(/prefer-(?:native|mcp)/g) ?? []);
    const preference = options.preference ?? options.history;
    assert.deepEqual(markers, preference ? [preference] : [], label);
    const direct = declared(first);
    const names = deferred(requests[1]!, listId);
    const nested = names
      .filter((name) => name.startsWith('multi_agent_v1__'))
      .map((name) => name.slice('multi_agent_v1__'.length));
    const hasMcp = names.includes('mcp__fixture__inspect');
    assert.equal(hasMcp, !!options.fixture, label);
    assert.deepEqual(nested, generation === 'v1' && enabled ? v1 : [], label);
    assert.deepEqual(
      direct,
      generation === 'v2' && (enabled || options.historyTools) ? v2 : [],
      label,
    );
    const result = requests[2]!.input.find(
      (i) => i.type === 'function_call_output' && i.call_id === spawnId,
    );
    assert(result && typeof result.output === 'string');
    if (enabled) {
      const receipt = JSON.parse(result.output);
      assert(generation === 'v2' ? receipt.task_name : receipt.agent_id, label);
    } else {
      assert.match(result.output, /unsupported call: .*spawn_agent/, label);
      assert.equal(childRequests, 0);
    }
    console.log(
      JSON.stringify({
        model: t.model,
        label,
        markers,
        direct,
        nested,
        hasMcp,
        spawn: enabled ? 'accepted' : result.output,
      }),
    );
  }

  for (const generation of ['v1', 'v2'] as const) {
    const model = generation === 'v1' ? 'gpt-5.6-luna' : 'gpt-6.1-sol';
    const start = (config: object = {}) => p.thread({ model, config });
    await sample(await start(), 'default', generation, true);
    const mode = await p.thread({ model, multiAgentMode: 'proactive' });
    assert.equal(
      (mode as ThreadStartResponse & { multiAgentMode: string }).multiAgentMode,
      'explicitRequestOnly',
    );
    await sample(mode, 'proactive-ignored', generation, true);
    const a = await start(mcp('online'));
    const b = await start(mcp('online'));
    assert.notEqual(a.thread.id, b.thread.id);
    await sample(a, 'first-a', generation, true, { preference: 'prefer-native', fixture: true });
    await sample(b, 'first-b', generation, true, { preference: 'prefer-mcp', fixture: true });
    await sample(await start(mcp('offline')), 'mcp-offline', generation, true, {
      preference: 'prefer-mcp',
    });
    await sample(await start({ ...off, ...mcp('online') }), 'off', generation, false, {
      fixture: true,
    });
    await sample(
      await start({ 'agents.enabled': false, 'features.multi_agent_v2': true }),
      'v2-flag-on',
      'v2',
      true,
    );

    const threadId = b.thread.id;
    const resume = (config?: object) =>
      p.thread({ model, threadId, excludeTurns: true, config }, 'thread/resume');
    await sample(await resume(off), 'warm-off', generation, true, {
      history: 'prefer-mcp',
      fixture: true,
    });
    await p.connect();
    const retained = { history: 'prefer-mcp', historyTools: true } as const;
    await sample(await resume({ ...off, ...mcp('online') }), 'cold-off', generation, false, {
      ...retained,
      fixture: true,
    });
    await sample(
      await p.thread({ model, threadId, excludeTurns: true }, 'thread/fork'),
      'fork-off',
      generation,
      false,
      retained,
    );
    await p.connect();
    await sample(await resume(), 'cold-again', generation, false, retained);
    const independent = await p.thread(
      { model, threadId: a.thread.id, excludeTurns: true },
      'thread/resume',
    );
    await sample(independent, 'cold-a', generation, true, { history: 'prefer-native' });
    await sample(
      await p.thread({ model, threadId: a.thread.id, excludeTurns: true }, 'thread/fork'),
      'fork-a',
      generation,
      true,
      { history: 'prefer-native' },
    );
  }
}, '[agents]\nenabled=true\n');
