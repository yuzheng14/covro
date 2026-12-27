/** Exact installed CLI, scratch homes and a loopback Responses endpoint. No account or inference. */
import assert from 'node:assert/strict';
import { execFileSync, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ThreadStartResponse } from '../../src/codex/generated/v2/ThreadStartResponse.js';
import type { TurnStartResponse } from '../../src/codex/generated/v2/TurnStartResponse.js';
import type { TurnCompletedNotification } from '../../src/codex/generated/v2/TurnCompletedNotification.js';
import { RpcTransport, type RpcNotification } from '../../src/codex/transport.js';

export type ModelRequest = {
  tools?: { name?: string; type: string; tools?: { name: string }[] }[];
  input: {
    type: string;
    role?: string;
    call_id?: string;
    output?: unknown;
    content?: unknown;
    tools?: ModelRequest['tools'];
  }[];
  instructions?: string;
};
export function answer(text: string) {
  return {
    type: 'message',
    role: 'assistant',
    phase: 'final_answer',
    content: [{ type: 'output_text', text }],
  };
}
let seq = 0;
export function finish(res: ServerResponse, value: object) {
  const id = 'response-' + ++seq;
  const item = { id: 'item-' + seq, ...value };
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const event of [
    { type: 'response.created', response: { id } },
    { type: 'response.output_item.done', output_index: 0, item },
    {
      type: 'response.completed',
      response: {
        id,
        status: 'completed',
        output: [item],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
      },
    },
  ])
    res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n');
  res.end();
}
export async function until(ready: () => boolean, label: string) {
  const end = Date.now() + 15000;
  while (!ready()) {
    assert(Date.now() < end, 'Timeout waiting for ' + label);
    await sleep(20);
  }
}

export class Probe {
  readonly requests: ModelRequest[] = [];
  readonly events: RpcNotification[] = [];
  readonly completed: TurnCompletedNotification[] = [];
  respond = (res: ServerResponse, _body: ModelRequest) => finish(res, answer('probe-ok'));
  private child?: ChildProcessWithoutNullStreams;
  rpc!: RpcTransport;
  readonly cwd: string;
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    private binary: string,
    root: string,
  ) {
    this.cwd = join(root, 'project');
    this.env = {
      PATH: process.env.PATH,
      HOME: root,
      CODEX_HOME: join(root, 'codex'),
      TMPDIR: root,
    };
  }
  async connect() {
    await this.stop();
    const child = spawn(this.binary, ['app-server', '--listen', 'stdio://'], {
      cwd: this.cwd,
      env: this.env,
      stdio: 'pipe',
    });
    this.child = child;
    child.stderr.resume();
    const rpc = (this.rpc = new RpcTransport(child.stdin, child.stdout));
    rpc.on('notification', (event: RpcNotification) => {
      this.events.push(event);
      if (event.method === 'turn/completed')
        this.completed.push(event.params as TurnCompletedNotification);
    });
    rpc.on('request', ({ id }) => void rpc.reject(id, -32601, 'No callbacks in probe'));
    await rpc.request('initialize', {
      clientInfo: { name: 'covro_probe', version: '0.1.0' },
      capabilities: { experimentalApi: true },
    });
    await rpc.notify('initialized');
  }
  async stop() {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child, 'close');
    child.stdin.end();
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
    try {
      await closed;
    } finally {
      clearTimeout(timer);
    }
  }
  async thread(
    params: object = {},
    method: 'thread/start' | 'thread/fork' | 'thread/resume' = 'thread/start',
  ) {
    return this.rpc.request<ThreadStartResponse>(method, { cwd: this.cwd, ...params });
  }
  async start(threadId: string, text: string, params: object = {}) {
    const { turn } = await this.rpc.request<TurnStartResponse>('turn/start', {
      threadId,
      input: [{ type: 'text', text, text_elements: [] }],
      ...params,
    });
    return turn.id;
  }
  async wait(threadId: string, turnId: string) {
    const done = () => this.completed.find((e) => e.threadId === threadId && e.turn.id === turnId);
    await until(() => !!done(), 'turn ' + turnId);
    const { turn } = done()!;
    assert.equal(turn.status, 'completed', turn.error?.message);
    return turn;
  }
  async turn(threadId: string, text: string, params: object = {}) {
    const first = this.requests.length;
    await this.wait(threadId, await this.start(threadId, text, params));
    const requests = this.requests.slice(first);
    assert.equal(requests.length, 1);
    return requests[0]!;
  }
  async setup(extra: string) {
    const home = this.env.CODEX_HOME!;
    await mkdir(home);
    await mkdir(this.cwd);
    assert.equal(
      execFileSync(this.binary, ['--version'], {
        cwd: this.cwd,
        env: this.env,
        encoding: 'utf8',
      }).trim(),
      'codex-cli 0.179.0',
    );
    await writeFile(join(home, 'AGENTS.md'), 'PROBE_GLOBAL');
    await writeFile(join(this.cwd, 'AGENTS.md'), 'PROBE_PROJECT');
    await writeFile(
      join(home, 'config.toml'),
      `model = "gpt-6.1-sol"
model_provider = "stub"
approval_policy = "never"
default_permissions = ":read-only"
developer_instructions = "PROBE_DEVELOPER"
web_search = "disabled"
[model_providers.stub]
name = "Offline fixture"
base_url = "http://[::1]:8935/v1"
wire_api = "responses"
requires_openai_auth = false
request_max_retries = 0
stream_max_retries = 0
[features]
background_paginated_rollout_migration = false
shell_tool = false
plugins = false
hooks = false
memories = false
[projects.${JSON.stringify(this.cwd)}]
trust_level = "trusted"
${extra}`,
    );
  }
}

export async function verify(run: (probe: Probe) => Promise<void>, extra = '') {
  const binary = process.argv[2];
  assert(binary && isAbsolute(binary), 'Pass absolute path to installed Codex CLI 0.179.0');
  const root = await mkdtemp(join(tmpdir(), 'covro-probe-'));
  const probe = new Probe(binary, root);
  const server = createServer(async (req, res) => {
    if (req.url !== '/v1/responses' || req.method !== 'POST') return res.writeHead(404).end();
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    let body: ModelRequest;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString()) as ModelRequest;
      if (!Array.isArray(body.input) || !body.input.length) return res.writeHead(400).end();
    } catch {
      return res.writeHead(400).end();
    }
    if (JSON.stringify(body.input).includes('Generate a concise'))
      return finish(res, answer('{"title":"Probe"}'));
    probe.requests.push(body);
    try {
      probe.respond(res, body);
    } catch (error) {
      res.writeHead(400).end(String(error));
    }
  });
  try {
    await probe.setup(extra);
    server.listen(8935, '::1');
    await once(server, 'listening');
    await probe.connect();
    await run(probe);
  } finally {
    await probe.stop();
    server.closeAllConnections();
    server.close();
    await rm(root, { recursive: true, force: true });
  }
}
