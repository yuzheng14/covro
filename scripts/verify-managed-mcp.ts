/** Opt-in real Codex check: fresh home, local model stub, no account or remote inference. */
import assert from 'node:assert/strict';
import { CODEX_COMPATIBILITY } from '../src/codex/compatibility.js';
import { createServer } from 'node:http';
import { createServer as createPortProbe } from 'node:net';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CodexAdapter } from '../src/codex/adapter.js';
import { HISTORY_PAGE_SIZE } from '../src/codex/history-cursor.js';
import { startGateway } from '../src/server/main.js';
import { parseConfig } from '../src/server/config.js';

const args = process.argv.slice(2);
const binaryIndex = args.indexOf('--binary');
assert(
  binaryIndex >= 0 && args[binaryIndex + 1],
  'Pass --binary selecting an existing verified Codex installation',
);
const binary = resolve(args[binaryIndex + 1]!);
const root = await realpath(await mkdtemp(join(tmpdir(), 'covro-mcp-native-')));
const home = join(root, 'home');
const source = join(root, 'source');
const target = join(root, 'target');
await Promise.all([home, source, target].map((path) => mkdir(path)));
const checks: string[] = [];
const fired = new Set<string>();
const outputs: string[] = [];
const teamCalls = new Map<string, string>();
let nextId = 1;
let modelFailure: Error | undefined;
let allowCreation = false;
let approvals = 0;
let loopId: string | undefined;
let agentSource: string | undefined;
let agentTarget: string | undefined;
const alertPrompt = 'Notify me when the summary is ready.';
const routed = 'Can you confirm the release checklist is clear?';
const returned = 'The release checklist is clear. Thanks for checking.';
const occupiedKey = randomUUID();
const replyKey = randomUUID();
const sendKey = randomUUID();
const archiveKey = randomUUID();
const unarchiveKey = randomUUID();
const receivedByModel = new Set<string>();
let decisionReceived = false;
const model = createServer(async (request, response) => {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString()) as {
      input?: { type: string; [key: string]: unknown }[];
      tools?: unknown[];
    };
    const input = JSON.stringify(body.input);
    for (const item of body.input ?? [])
      if (item.type === 'custom_tool_call_output') outputs.push(JSON.stringify(item));
    const title = input.includes('Generate a concise');
    const task = JSON.stringify(body.input?.filter((item) => item.role === 'user').at(-1));
    const recap = task.includes('covro-mcp-probe-recap');
    if (title || recap) assert.equal(body.tools?.length ?? 0, 0);
    const agentEnvelope = body.input?.filter((entry) => entry.role === 'user').at(-1);
    for (const entry of body.input ?? []) {
      if (entry.role !== 'user' || !Array.isArray(entry.content)) continue;
      for (const part of entry.content) {
        if (
          typeof part.text !== 'string' ||
          !part.text.startsWith('Covro delivered the following Agent message.')
        )
          continue;
        const { source_thread_id, message } = JSON.parse(part.text.split('\n').at(-1)!);
        if (message.includes('Bilingual') && source_thread_id === agentSource)
          decisionReceived = true;
        if (message !== routed && message !== returned) continue;
        assert.equal(source_thread_id, message === routed ? agentSource : agentTarget);
        receivedByModel.add(message);
      }
    }
    const archiveAction = task.includes('covro-probe-archive-target')
      ? 'archive_session'
      : task.includes('covro-probe-unarchive-target')
        ? 'unarchive_session'
        : undefined;
    const taskPhase = task.includes('covro-agent-send')
      ? 'message-send'
      : task.includes(routed) && JSON.stringify(agentEnvelope).includes('Covro delivered')
        ? 'message-reply'
        : task.includes('covro-agent-occupied')
          ? 'message-occupied'
          : task.includes('covro-agent-recover')
            ? 'message-recover'
            : task.includes('covro-mcp-probe-denied')
              ? 'denied'
              : task.includes('covro-mcp-probe-parent')
                ? 'parent'
                : task.includes('covro-mcp-probe-restart')
                  ? 'restart'
                  : task.includes('covro-mcp-probe-external')
                    ? 'external'
                    : task.includes('covro-mcp-probe-loop-denied')
                      ? 'loop-denied'
                      : task.includes('covro-mcp-probe-loop-create')
                        ? 'loop-create'
                        : task.includes('covro-mcp-probe-loop-update')
                          ? 'loop-update'
                          : '';
    const teamPhase = [...teamCalls.keys()].find((marker) => task.includes(marker));
    const phase =
      teamPhase ??
      (task.includes(alertPrompt)
        ? 'explicit-alert'
        : task.includes('covro-probe-unassigned')
          ? 'unassigned'
          : (archiveAction ?? taskPhase));
    let item: Record<string, unknown>;
    if (!title && phase && !fired.has(phase)) {
      fired.add(phase);
      const find = 'const all = ALL_TOOLS.filter(t => /^mcp__covro_[a-f0-9]{32}__/.test(t.name));';
      const loopCode =
        phase === 'loop-create' || phase === 'loop-denied'
          ? "const create = all.find(t => t.name.endsWith('__create_loop')); if (!create) throw new Error('Missing Covro loop tool'); text(await tools[create.name]({prompt:'Verify project status',interval_minutes:60}));"
          : phase === 'loop-update'
            ? `const list = all.find(t => t.name.endsWith('__list_loops')); text(await tools[list.name]({})); const update = all.find(t => t.name.endsWith('__update_loop')); text(await tools[update.name]({loop_id:${JSON.stringify(loopId)},version:0,action:'set_interval',interval_minutes:90}));`
            : '';
      const discoverTarget =
        phase === 'message-send'
          ? "const list = all.find(t => t.name.endsWith('__list_sessions')); if (!list) throw new Error('Missing Covro session discovery tool'); const result = await tools[list.name]({project_id:'target',query:'Agent B'}); text(result); const matches = result.structuredContent?.sessions; if (matches?.length !== 1) throw new Error('Expected one unarchived target'); args.target_thread_id = matches[0].thread_id; text(await tools[list.name]({project_id:'target',query:'Agent B',archived:true}));"
          : '';
      const messageCode = phase.startsWith('message-')
        ? `const send = all.find(t => t.name.endsWith('__send_session_message')); if (!send) throw new Error('Missing Covro messaging tool'); const args = ${JSON.stringify(
            {
              target_thread_id:
                phase === 'message-send'
                  ? undefined
                  : phase === 'message-reply'
                    ? agentSource
                    : agentTarget,
              message:
                phase === 'message-reply'
                  ? returned
                  : phase === 'message-send'
                    ? routed
                    : 'One delivery after release.',
              request_key:
                phase === 'message-reply'
                  ? replyKey
                  : phase === 'message-send'
                    ? sendKey
                    : occupiedKey,
            },
          )}; ${discoverTarget} text(await tools[send.name](args)); if (${phase === 'message-send'}) text(await tools[send.name](args)); if (${phase === 'message-recover'}) { text(await tools[send.name]({...args, target_thread_id:'missing-session'})); text(await tools[send.name]({...args, request_key:${JSON.stringify(randomUUID())}, target_thread_id:${JSON.stringify(randomUUID())}})); text(await tools[send.name]({...args, request_key:${JSON.stringify(randomUUID())}})); }`
        : '';
      const archiveCode = archiveAction
        ? `${find} const list = all.find(t => t.name.endsWith('__list_sessions'));
          const result = await tools[list.name]({project_id:'target',query:'Agent B',archived:${archiveAction === 'unarchive_session'}});
          const peer = result.structuredContent?.sessions.find(session => session.title === 'Agent B');
          if (!peer) throw new Error('Expected Agent B in session discovery');
          const change = all.find(t => t.name.endsWith('__${archiveAction}'));
          const args = {target_thread_id: peer.thread_id, request_key:${JSON.stringify(archiveAction === 'archive_session' ? archiveKey : unarchiveKey)}};
          const first = await tools[change.name](args);
          const replay = await tools[change.name](args);
          if (JSON.stringify(first.structuredContent) !== JSON.stringify(replay.structuredContent)) throw new Error('Archive receipt changed on replay');
          text(replay);`
        : '';
      const unassignedCode =
        phase === 'unassigned'
          ? `${find} const create = all.find(t => t.name.endsWith('__create_session'));
          const list = all.find(t => t.name.endsWith('__list_sessions'));
          const invalid = await tools[create.name]({prompt:'Missing project ID'});
          if (!invalid.isError) throw new Error('Missing project_id was accepted');
          text('omitted-rejected');
          const result = await tools[create.name]({project_id:null,prompt:'Summarize the review notes.', notifications:false});
          const receipt = result.structuredContent;
          if (receipt?.project_id !== null || receipt.stage !== 'submitted') throw new Error('Expected unassigned receipt');
          const page = await tools[list.name]({project_id:null});
          if (!page.structuredContent?.sessions.some(s => s.thread_id === receipt.thread_id)) throw new Error('Unassigned child missing');
          text('unassigned-discovered:' + receipt.url);`
          : '';
      const alertCode =
        phase === 'explicit-alert'
          ? `${find} const notify = all.find(t => t.name.endsWith('__notify_user'));
          const args = {title:'Review ready',message:'Please check the summary.',request_key:${JSON.stringify(randomUUID())}};
          const first = await tools[notify.name](args);
          const replay = await tools[notify.name](args);
          if (first.structuredContent?.status !== 'received' || replay.structuredContent?.notification_id !== first.structuredContent.notification_id) throw new Error('Expected a stable alert receipt');
          text('alert-replayed');`
          : '';
      const taskCode = messageCode
        ? `${find} ${messageCode}`
        : loopCode
          ? `${find} ${loopCode}`
          : phase === 'external'
            ? `${find} if (all.length) throw new Error('External process unexpectedly received Covro tools'); text('external-no-covro');`
            : `${find} const list = all.find(t => t.name.endsWith('__list_projects')); if (!list) throw new Error('Missing Covro projects tool'); text(await tools[list.name]({})); ${phase === 'parent' || phase === 'denied' ? "const create = all.find(t => t.name.endsWith('__create_session')); text(await tools[create.name]({project_id:'target',prompt:'covro-mcp-probe-child'}));" : ''}`;
      item = {
        type: 'custom_tool_call',
        id: `ctc_${nextId++}`,
        call_id: `call_${nextId++}`,
        name: 'exec',
        namespace: 'functions',
        input: teamPhase
          ? find + teamCalls.get(teamPhase)
          : alertCode || unassignedCode || archiveCode || taskCode,
      };
    } else {
      if (phase === 'message-send')
        await waitFor(
          () => outputs.some((output) => output.includes(replyKey) && output.includes('queued')),
          'queued reply while A is active',
        );
      item = {
        type: 'message',
        id: `msg_${nextId++}`,
        role: 'assistant',
        content: [
          {
            type: 'output_text',
            text: recap
              ? JSON.stringify({ summary: 'Local MCP recap verification complete.' })
              : title
                ? JSON.stringify({ title: 'MCP verification' })
                : 'Local MCP verification complete.',
          },
        ],
        phase: 'final_answer',
      };
    }
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const event of [
      { type: 'response.created', response: { id: `response_${nextId}` } },
      { type: 'response.output_item.done', output_index: 0, item },
      {
        type: 'response.completed',
        response: {
          id: `response_${nextId}`,
          status: 'completed',
          output: [item],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        },
      },
    ])
      response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    response.end();
  } catch (error) {
    modelFailure = error as Error;
    response.writeHead(500);
    response.end();
  }
});
model.listen(0, '127.0.0.1');
await once(model, 'listening');
const modelAddress = model.address();
assert(modelAddress && typeof modelAddress !== 'string');
const toml = `model="gpt-6.1-sol"\nmodel_provider="mcp_probe"\napproval_policy="on-request"\ndefault_permissions=":read-only"\n[features]\nbackground_paginated_rollout_migration=false\n[model_providers.mcp_probe]\nname="Local MCP probe"\nbase_url="http://127.0.0.1:${modelAddress.port}/v1"\nwire_api="responses"\nrequires_openai_auth=false\nrequest_max_retries=0\nstream_max_retries=0\n[mcp_servers.covro]\ncommand="/unused-user-covro-server"\nenabled=false\n[mcp_servers."local.tools"]\ncommand="/unused-dotted-server"\nenabled=false\n`;
await writeFile(join(home, 'config.toml'), toml);
const portProbe = createPortProbe();
portProbe.listen(0, '127.0.0.1');
await once(portProbe, 'listening');
const webAddress = portProbe.address();
assert(webAddress && typeof webAddress !== 'string');
await new Promise<void>((resolve) => portProbe.close(() => resolve()));
const origin = `http://127.0.0.1:${webAddress.port}`;
const config = parseConfig(
  {
    port: webAddress.port,
    publicOrigin: [origin],
    dataDir: join(root, 'data'),
    codex: { binary, home },
    projects: [
      { id: 'source', name: 'Source project', path: source },
      { id: 'target', name: 'Target project', path: target },
    ],
  },
  join(root, 'config.json'),
);
let runtime: Awaited<ReturnType<typeof startGateway>> | undefined;
let external: CodexAdapter | undefined;
const completed = new Set<string>();
async function waitFor(test: () => boolean, description: string) {
  const until = Date.now() + 30_000;
  while (!test()) {
    if (modelFailure) throw modelFailure;
    assert(Date.now() < until, `Timed out: ${description}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
async function gatewayTurn(threadId: string, text: string) {
  const op = await runtime!.service.startTurn(threadId, { clientOperationId: randomUUID(), text });
  const id = (op.result as { turnId: string }).turnId;
  await waitFor(
    () =>
      runtime!.service.projection
        .get(threadId)
        ?.turns.some((turn) => turn.id === id && turn.status === 'completed') === true,
    `gateway turn ${text}`,
  );
}
function acceptProbeApprovals(managedRuntime: NonNullable<typeof runtime>) {
  managedRuntime.codex.onEvent((event) => {
    if (event.type !== 'action') return;
    if (
      event.action.kind !== 'elicitation' ||
      event.action.elicitation?.serverName !== managedRuntime.mcp.name
    ) {
      modelFailure = new Error('Unexpected approval requested by native probe');
      return;
    }
    approvals++;
    void managedRuntime.service
      .resolveAction(event.action.actionId, {
        clientOperationId: randomUUID(),
        resolution: { decision: allowCreation ? 'accept' : 'decline' },
      })
      .catch((error: Error) => {
        modelFailure = error;
      });
  });
}

try {
  runtime = await startGateway(config, { staticDir: resolve('dist/web') });
  assert.equal(runtime.codex.diagnostics().codexVersion, CODEX_COMPATIBILITY.recommended);
  assert.equal(runtime.codex.ready, true);
  const pid = runtime.codex.pid;
  acceptProbeApprovals(runtime);
  const parent = await runtime.service.createThread('source', { clientOperationId: randomUUID() });
  const parentId = (parent.result as { threadId: string }).threadId;
  await gatewayTurn(parentId, 'covro-mcp-probe-denied');
  await waitFor(
    () => runtime!.service.projection.get(parentId)?.title === 'MCP verification',
    'automatic title with injected MCP configuration',
  );
  assert.equal((await runtime.codex.readThreadMetadata(parentId)).title, 'MCP verification');
  checks.push('Automatic title is generated without tools and persisted with injected MCP enabled');
  assert(runtime.codex.recapThread);
  assert.equal(
    await runtime.codex.recapThread(parentId, 'covro-mcp-probe-recap'),
    'Local MCP recap verification complete.',
  );
  checks.push('Explicit recap completes without tools with the same injected MCP configuration');
  assert.equal((await runtime.service.listThreads('target')).data.length, 0);
  assert.equal(approvals, 1);
  checks.push('Declining the native MCP write approval creates no session');
  allowCreation = true;
  await gatewayTurn(parentId, 'covro-mcp-probe-parent');
  const targetThreads = (await runtime.service.listThreads('target')).data;
  assert.equal(
    targetThreads.length,
    1,
    JSON.stringify({ targetThreads, parent: runtime.service.projection.get(parentId), outputs }),
  );
  const childId = targetThreads[0]!.id;
  await waitFor(
    () => runtime!.service.projection.get(childId)?.status === 'completed',
    'child completion',
  );
  const child = await runtime.service.getThread(childId);
  assert.equal(child.cwd, target);
  assert.equal(child.managed, true);
  assert.equal(child.historyVisible, true);
  assert(
    child.turns.some((turn) => turn.items.some((item) => item.text === 'covro-mcp-probe-child')),
  );
  assert.equal(runtime.codex.pid, pid);
  checks.push('Native Code Mode discovers and calls list_projects and create_session through MCP');
  checks.push(
    'Parent waiting on MCP can create and submit a child in the selected project on the same app-server',
  );
  await gatewayTurn(childId, 'covro-mcp-probe-followup');
  checks.push('Covro continues the MCP-created conversation without writer conflict');
  const completions: string[] = [];
  const notices: string[] = [];
  const anchors: unknown[] = [];
  const readAnchors = async (threadId: string) => {
    const thread = await runtime!.service.getThread(threadId);
    return thread.turns.flatMap((turn) =>
      turn.items.flatMap((item) =>
        item.agentNotification
          ? [{ id: item.agentNotification.id, turnId: turn.id, itemId: item.id }]
          : [],
      ),
    );
  };
  const stopObserving = runtime.service.subscribeOverview((event) => {
    if (event.type !== 'event' || !event.threadId) return;
    if (
      event.kind === 'turnCompletion' &&
      'notificationsMuted' in event.payload &&
      event.payload.notificationsMuted
    )
      completions.push(event.threadId);
    if (event.kind === 'agentNotification') {
      notices.push(event.threadId);
      const { id, turnId, itemId } =
        event.payload as import('../src/shared/types.js').AgentNotification;
      anchors.push({ id, turnId, itemId });
    }
  });
  await gatewayTurn(parentId, 'covro-probe-unassigned');
  const unassigned = (await runtime.service.listThreads(null)).data;
  assert.equal(unassigned.length, 1, JSON.stringify(outputs));
  const unassignedId = unassigned[0]!.id;
  assert(
    outputs.some((output) => output.includes('omitted-rejected')),
    JSON.stringify(outputs),
  );
  const unassignedUrl =
    origin +
    '/#notification=' +
    encodeURIComponent(JSON.stringify({ threadId: unassignedId, projectId: '@unassigned' }));
  assert(
    outputs.some((output) => output.includes('unassigned-discovered:' + unassignedUrl)),
    JSON.stringify(outputs),
  );
  await waitFor(
    () => runtime!.service.projection.get(unassignedId)?.status === 'completed',
    'unassigned child completion',
  );
  checks.push(
    'Native Code Mode rejects omitted project_id, creates with explicit null and discovers the new unassigned session',
  );
  assert.deepEqual(completions, [unassignedId]);
  await gatewayTurn(unassignedId, alertPrompt);
  stopObserving();
  assert.deepEqual(completions, [unassignedId, unassignedId]);
  assert.deepEqual(notices, [unassignedId]);
  assert.deepEqual(await readAnchors(unassignedId), anchors);
  assert(outputs.some((output) => output.includes('alert-replayed')));
  checks.push(
    'The unassigned session is muted from its first completion and repeated native notify_user calls deliver one live notice',
  );
  allowCreation = false;
  const approvalsBeforeLoop = approvals;
  await gatewayTurn(parentId, 'covro-mcp-probe-loop-denied');
  assert.equal(approvals, approvalsBeforeLoop + 1);
  assert.equal((await runtime.service.listSessionLoops(parentId)).length, 0);
  checks.push('Declining the native MCP write approval creates no loop');
  allowCreation = true;
  await gatewayTurn(parentId, 'covro-mcp-probe-loop-create');
  const loops = await runtime.service.listSessionLoops(parentId);
  assert.equal(loops.length, 1, JSON.stringify(outputs));
  assert.equal(loops[0]!.intervalMs, 60 * 60_000);
  loopId = loops[0]!.id;
  await gatewayTurn(parentId, 'covro-mcp-probe-loop-update');
  assert.equal(
    (await runtime.service.listSessionLoops(parentId))[0]?.intervalMs,
    90 * 60_000,
    JSON.stringify(outputs),
  );
  assert.equal((await runtime.service.listSessionLoops(childId)).length, 0);
  checks.push('Native Code Mode lists, creates and updates loops in its active managed session');
  agentSource = parentId;
  agentTarget = childId;
  await runtime.service.renameThread(parentId, {
    clientOperationId: randomUUID(),
    name: 'Agent A',
  });
  await runtime.service.renameThread(childId, { clientOperationId: randomUUID(), name: 'Agent B' });
  runtime.service.setThreadNotifications(childId, false);
  const priorTargetTurns = (await runtime.service.getThread(childId)).turns.length;
  const archived = await runtime.service.createThread('target', {
    clientOperationId: randomUUID(),
  });
  const archivedId = (archived.result as { threadId: string }).threadId;
  await gatewayTurn(archivedId, 'Prepare a session for the archive filter probe.');
  await runtime.service.renameThread(archivedId, {
    clientOperationId: randomUUID(),
    name: 'Agent B archived control',
  });
  await runtime.service.setThreadArchived(archivedId, {
    clientOperationId: randomUUID(),
    archived: true,
  });
  async function webListsB(archived: boolean) {
    const response = await fetch(`${origin}/api/projects/target/threads?archived=${archived}`);
    assert(response.ok);
    const page = (await response.json()) as { data: { id: string; archived: boolean }[] };
    return page.data.some((thread) => thread.id === childId && thread.archived === archived);
  }
  await gatewayTurn(parentId, 'covro-probe-archive-target');
  assert(outputs.some((output) => output.includes(archiveKey) && output.includes('acknowledged')));
  assert(await webListsB(true));
  assert(!(await webListsB(false)));
  await gatewayTurn(parentId, 'covro-probe-unarchive-target');
  assert(
    outputs.some((output) => output.includes(unarchiveKey) && output.includes('acknowledged')),
  );
  assert(await webListsB(false));
  assert(!(await webListsB(true)));
  assert.equal((await runtime.service.getThread(childId)).turns.length, priorTargetTurns);
  assert.equal(runtime.service.projection.get(childId)?.managed, false);
  checks.push(
    'Native MCP archives an idle peer, discovers it among archives, and explicitly restores it without a turn or writer. Both keys replay their durable receipts and both Web list filters reflect the change.',
  );
  await gatewayTurn(parentId, 'covro-agent-send');
  assert(
    outputs.some(
      (output) => output.includes(archivedId) && output.includes('Agent B archived control'),
    ),
  );
  checks.push(
    'Native Code Mode searches by title, selects an unarchived target with no supplied ID, and can explicitly list the archived title match',
  );
  await waitFor(() => receivedByModel.has(returned), 'queued reply reaches native model input');
  const sides = async () => {
    const items = async (id: string) =>
      (await runtime!.service.getThread(id)).turns
        .flatMap((turn) => turn.items)
        .filter((item) => item.sessionMessage)
        .map(({ text, sessionMessage }) => ({ text, ...sessionMessage }));
    return { a: await items(parentId), b: await items(childId) };
  };
  const seen = {
    a: [
      {
        text: routed,
        direction: 'outgoing',
        sourceThreadId: parentId,
        targetThreadId: childId,
        kind: 'agent',
        status: 'delivered',
      },
      {
        text: returned,
        direction: 'incoming',
        sourceThreadId: childId,
        targetThreadId: parentId,
        kind: 'agent',
        status: 'delivered',
      },
    ],
    b: [
      {
        text: routed,
        direction: 'incoming',
        sourceThreadId: parentId,
        targetThreadId: childId,
        kind: 'agent',
        status: 'delivered',
      },
      {
        text: returned,
        direction: 'outgoing',
        sourceThreadId: childId,
        targetThreadId: parentId,
        kind: 'agent',
        status: 'delivered',
      },
    ],
  };
  assert.deepEqual(await sides(), seen);
  assert.equal((await runtime.service.getThread(childId)).turns.length, priorTargetTurns + 1);
  assert(outputs.some((output) => output.includes(sendKey) && output.includes('delivered')));
  // A can see the queued message before B's next model request reports the tool receipt.
  await waitFor(
    () => outputs.some((output) => output.includes(replyKey) && output.includes('queued')),
    'queued reply receipt in B',
  );
  assert.deepEqual([...receivedByModel], [routed, returned]);
  checks.push(
    'Native managed MCP starts one idle turn despite a repeated key and queues the reverse reply into the active turn; both model requests include the trusted source',
  );
  await runtime.close();
  runtime = await startGateway(config, { staticDir: resolve('dist/web') });
  acceptProbeApprovals(runtime);
  assert.deepEqual(await sides(), seen);
  checks.push('Both directions and the original bodies survive a full Covro and Codex restart');
  assert.equal((await runtime.service.getThread(unassignedId)).notificationsMuted, true);
  assert.deepEqual(await readAnchors(unassignedId), anchors);
  checks.push(
    'Live and cold history anchor a repeated alert only to its first accepted native call',
  );
  assert.equal((await runtime.service.getThread(childId)).notificationsMuted, true);
  assert(!(await runtime.service.getThread(parentId)).notificationsMuted);
  checks.push(
    'MCP presets and manual mutes survive archive restoration, replies to the parent and gateway restart without muting the parent',
  );
  await runtime.service.resumeThread(parentId, { clientOperationId: randomUUID() });
  external = new CodexAdapter({ binary, home });
  await external.start();
  await external.resumeThread(childId, target);
  await gatewayTurn(parentId, 'covro-agent-occupied');
  assert(
    outputs.some((output) => output.includes('THREAD_IN_USE')),
    JSON.stringify(outputs),
  );
  assert.equal((await runtime.service.getThread(childId)).turns.length, priorTargetTurns + 1);
  await external.stop();
  external = undefined;
  checks.push('An independent writer occupying idle B cannot receive a turn from the managed tool');

  const forged = new Client({ name: 'untrusted-source-probe', version: '1' });
  try {
    await forged.connect(new StreamableHTTPClientTransport(new URL(runtime.mcp.url)));
    assert(!(await forged.listTools()).tools.some((tool) => tool.name === 'send_session_message'));
    const spoofed = await forged.callTool({
      name: 'send_session_message',
      arguments: { target_thread_id: childId, message: 'Never delivered' },
      _meta: { threadId: parentId, callId: randomUUID() },
    });
    assert.equal(spoofed.isError, true);
  } finally {
    await forged.close();
  }
  await gatewayTurn(parentId, 'covro-agent-recover');
  const recoveryReceipt = outputs.find(
    (output) => output.includes('OPERATION_CONFLICT') && output.includes('delivered'),
  );
  assert(recoveryReceipt, JSON.stringify(outputs));
  assert(recoveryReceipt.includes('THREAD_NOT_FOUND'), recoveryReceipt);
  assert(recoveryReceipt.includes('THREAD_IN_USE'), recoveryReceipt);
  assert.equal((await runtime.service.getThread(childId)).turns.length, priorTargetTurns + 2);
  checks.push(
    'Forged metadata and a missing target are rejected; a definite writer failure is replayed unchanged, and a new intent reaches B once after the writer exits',
  );

  if (args.includes('--paginate-messages')) {
    for (let index = 0; index < HISTORY_PAGE_SIZE; index++)
      await gatewayTurn(parentId, `History check ${index + 1}`);
    const recent = await runtime.service.getThread(parentId);
    assert(recent.history?.olderCursor);
    const page = await runtime.service.getThreadHistory(parentId, recent.history.olderCursor);
    assert.deepEqual(
      page.turns
        .flatMap((turn) => turn.items)
        .filter(
          (item) =>
            item.sessionMessage?.status === 'delivered' &&
            [routed, returned].includes(item.text ?? ''),
        )
        .map(({ text, sessionMessage }) => ({ text, ...sessionMessage })),
      seen.a,
    );
    checks.push(
      'Native paginated history retains both message directions and source IDs on an older page',
    );
  }
  if (args.includes('--teams')) {
    const { teams } = runtime.service;
    const user = { kind: 'user' } as const;
    await teams.execute(user, {
      type: 'setEnabled',
      enabled: true,
      expectedVersion: teams.status().version,
      requestKey: randomUUID(),
    });
    const { teamId } = await teams.execute(user, {
      type: 'createTeam',
      name: 'Release',
      leaderThreadId: parentId,
      memberThreadIds: [childId],
      requestKey: randomUUID(),
    });
    const board = async () => (await teams.read(user)).teams.find((t) => t.id === teamId)!;
    const call = async (
      threadId: string,
      tool: string,
      input: Record<string, unknown>,
      approve = true,
    ) => {
      const marker = 'covro-team-' + randomUUID();
      const write = tool !== 'list_team_tasks';
      const args = { team_id: teamId, ...(write ? { request_key: randomUUID() } : {}), ...input };
      teamCalls.set(
        marker,
        `
        const tool = all.find(t=>t.name.endsWith('__${tool}'));
        if (!tool) throw new Error('Missing managed Teams tool');
        const reply = await tools[tool.name](${JSON.stringify(args)});
        if (!reply.isError && reply.structuredContent) text('${marker}-ok');
      `,
      );
      const prior = approvals;
      allowCreation = approve;
      await gatewayTurn(threadId, marker);
      assert.equal(approvals, prior + Number(write), tool);
      assert.equal(
        outputs.some((output) => output.includes(marker + '-ok')),
        approve,
        tool,
      );
    };
    const before = (await runtime.service.getThread(childId)).turns.length;
    await call(parentId, 'create_team_task', {
      title: 'Quick start',
      assignee_thread_id: childId,
      deliverable: 'Guide',
    });
    const task = (await board()).tasks[0]!;
    const handoff = { task_id: task.id, expected_version: task.version };
    await call(parentId, 'dispatch_team_task', handoff, false);
    assert.equal((await board()).tasks[0]?.dispatch, undefined);
    assert.equal((await runtime.service.getThread(childId)).turns.length, before);
    await call(parentId, 'dispatch_team_task', handoff);
    await waitFor(
      () => runtime!.service.projection.get(childId)?.status === 'completed',
      'Teams dispatch completion',
    );
    const sent = (await board()).tasks[0]!;
    assert.equal(sent.dispatch?.status, 'delivered');
    assert.equal(sent.dispatch.accepted, false);
    assert.equal((await runtime.service.getThread(childId)).turns.length, before + 1);
    checks.push(
      'Registration and declined dispatch stay silent. Approved dispatch starts one turn without claiming acceptance.',
    );
    await call(childId, 'list_team_tasks', {});
    await call(childId, 'update_team_task', {
      task_id: task.id,
      expected_version: sent.version,
      status: 'in_progress',
    });
    await call(childId, 'create_team_task', {
      title: 'Check example',
      parent_task_id: task.id,
      assignee_thread_id: childId,
    });
    const [owner, subtask] = (await board()).tasks;
    assert.equal(owner?.dispatch?.accepted, true);
    assert.equal(subtask?.parentTaskId, task.id);
    await call(childId, 'publish_team_result', {
      task_id: task.id,
      expected_task_version: owner.version,
      title: 'Quick start',
      summary: 'Open Teams and select a task to see its deliverables.',
    });
    const result = (await board()).results[0]!;
    assert.equal(result.audience, 'leader');
    assert.equal(teams.status().unreadCount, 0);
    const route = { result_id: result.id, expected_version: result.version, audience: 'user' };
    await call(parentId, 'set_team_result_audience', route, false);
    assert.equal(teams.status().unreadCount, 0);
    await call(parentId, 'set_team_result_audience', route);
    assert.equal(teams.status().unreadCount, 1);
    checks.push(
      'Managed assignee takes and splits the task. Results stay internal until the leader approves sharing with the user.',
    );
    await call(childId, 'update_team_task', {
      task_id: task.id,
      expected_version: owner.version,
      status: 'blocked',
      waiting: { kind: 'user', reason: 'Which edition first?', options: ['English', 'Bilingual'] },
    });
    assert.equal(teams.status().waitingCount, 0);
    const refer = {
      brief: {
        context: 'The guide is ready in two languages.',
        impact: 'A joint release adds one day of layout review.',
        recommendation: 'Publish both editions together.',
      },
      task_id: task.id,
      expected_version: (await board()).tasks[0]!.version,
      audience: 'user',
    };
    await call(parentId, 'set_team_waiting_audience', refer, false);
    assert.equal(teams.status().waitingCount, 0);
    await call(parentId, 'set_team_waiting_audience', refer);
    assert.equal(teams.status().waitingCount, 1);
    await call(parentId, 'set_team_waiting_audience', {
      task_id: task.id,
      expected_version: (await board()).tasks[0]!.version,
      audience: 'leader',
    });
    assert.equal(teams.status().waitingCount, 0);
    const internal = {
      task_id: task.id,
      expected_version: (await board()).tasks[0]!.version,
      answer: 'Bilingual',
    };
    await call(parentId, 'answer_team_internal_question', internal, false);
    assert.equal((await board()).tasks[0]?.decisions?.length ?? 0, 0);
    await call(parentId, 'answer_team_internal_question', internal);
    assert.deepEqual((await board()).tasks[0]?.decisions?.at(-1)?.answeredBy, {
      kind: 'agent',
      threadId: parentId,
    });
    const answered = (await board()).tasks[0]!;
    assert.equal(answered.decisionPending, true);
    assert.equal(answered.dispatch, undefined);
    await call(parentId, 'dispatch_team_task', {
      task_id: task.id,
      expected_version: answered.version,
    });
    await waitFor(
      () => decisionReceived && runtime!.service.projection.get(childId)?.status === 'completed',
      'leader decision delivered to original assignee',
    );
    const delivered = (await board()).tasks[0]!;
    assert.equal(delivered.dispatch?.status, 'delivered');
    assert.equal(delivered.dispatch.accepted, false);
    await call(childId, 'update_team_task', {
      task_id: task.id,
      expected_version: delivered.version,
      status: 'in_progress',
    });
    const accepted = (await board()).tasks[0]!;
    assert.equal(accepted.dispatch?.accepted, true);
    assert(!accepted.decisionPending);
    checks.push(
      'Member questions stay internal. Native approval gates referral and a leader-attributed answer. Explicit dispatch returns the answer to the original member for acceptance.',
    );
  }
  await runtime.codex.stop();
  await runtime.codex.start();
  await runtime.service.resumeThread(childId, { clientOperationId: randomUUID() });
  await gatewayTurn(childId, 'covro-mcp-probe-restart');
  assert(fired.has('restart'));
  assert(outputs.some((output) => output.includes('project_id') && output.includes('target')));
  checks.push('Managed app-server restart reapplies the local MCP entry to resumed history');
  assert.equal(await readFile(join(home, 'config.toml'), 'utf8'), toml);
  checks.push(
    'User configuration, including an existing covro MCP entry, remains byte-for-byte unchanged',
  );
  const endpoint = runtime.mcp.url;
  await runtime.close();
  runtime = undefined;
  await assert.rejects(fetch(endpoint));
  checks.push('Gateway shutdown closes the local MCP endpoint');
  external = new CodexAdapter({ binary, home });
  external.onEvent((event) => {
    if (event.type === 'turn' && event.turn.status === 'completed') completed.add(event.turn.id);
  });
  await external.start();
  await external.resumeThread(childId, target);
  const turn = await external.startTurn(childId, target, 'covro-mcp-probe-external');
  await waitFor(() => completed.has(turn.id), 'external resumed turn');
  assert(outputs.some((output) => output.includes('external-no-covro')));
  checks.push(
    'Independent app-server with the same CODEX_HOME and resumed history has no injected Covro tools',
  );
  await external.stop();
  external = undefined;
  const report = {
    codexVersion: CODEX_COMPATIBILITY.recommended,
    inference: false,
    model: 'local HTTP stub',
    checks,
  };
  const outputIndex = args.indexOf('--output');
  if (outputIndex >= 0)
    await writeFile(resolve(args[outputIndex + 1]!), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  if (args.includes('--keep')) {
    runtime = await startGateway(config, { staticDir: resolve('dist/web') });
    const client = new Client({ name: 'covro-browser-evidence', version: '1' });
    await client.connect(new StreamableHTTPClientTransport(new URL(runtime.mcp.url)));
    await client.callTool({ name: 'list_projects', arguments: {} });
    const demo = await client.callTool({
      name: 'create_session',
      arguments: {
        project_id: 'target',
        prompt: 'Confirm this project is ready for a new task.',
        request_key: randomUUID(),
      },
    });
    await client.close();
    const demoContent = demo.structuredContent as { thread_id?: unknown } | undefined;
    assert.equal(typeof demoContent?.thread_id, 'string');
    const demoId = String(demoContent!.thread_id);
    assert.equal((await runtime.service.listSessionLoops(parentId))[0]?.intervalMs, 90 * 60_000);
    await waitFor(
      () => runtime!.service.projection.get(demoId)?.status === 'completed',
      'browser demo completion',
    );
    console.log(
      JSON.stringify({
        browserOrigin: origin,
        unassignedUrl,
        projectId: 'target',
        threadId: demoId,
        loopThreadId: parentId,
        agentA: parentId,
        agentB: childId,
        root,
        pid: process.pid,
      }),
    );
    await new Promise<void>((resolve) => {
      process.once('SIGINT', resolve);
      process.once('SIGTERM', resolve);
    });
  }
} finally {
  await external?.stop();
  await runtime?.close();
  model.closeAllConnections();
  await new Promise<void>((resolve) => model.close(() => resolve()));
  await rm(root, { recursive: true, force: true });
}
