/** Exercise the cache invalidation workaround on an exact, already installed native CLI. */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { RpcTransport, type RpcNotification } from '../src/codex/transport.js';
import type { ListMcpServerStatusResponse } from '../src/codex/generated/v2/ListMcpServerStatusResponse.js';
import type { McpServerToolCallResponse } from '../src/codex/generated/v2/McpServerToolCallResponse.js';
import type { ThreadStartResponse } from '../src/codex/generated/v2/ThreadStartResponse.js';
import type { TurnCompletedNotification } from '../src/codex/generated/v2/TurnCompletedNotification.js';
import type { TurnStartResponse } from '../src/codex/generated/v2/TurnStartResponse.js';

const [, , binary, version] = process.argv;
assert(binary && version, 'Pass a native Codex binary and its exact version');
const executable = resolve(binary);
assert.equal(
  execFileSync(executable, ['--version'], { encoding: 'utf8' }).trim(),
  'codex-cli ' + version,
);
const fixture = resolve(import.meta.dirname, '../tests/fixtures/reload-mcp.mjs');

async function until(check: () => boolean, label: string) {
  const deadline = Date.now() + 12000;
  while (!check()) {
    assert(Date.now() < deadline, 'Timed out waiting for ' + label);
    await delay(25);
  }
}

function snapshot(path: string) {
  return { bytes: readFileSync(path), modified: statSync(path, { bigint: true }).mtimeNs };
}

async function verify(root: string, mode: 'plugin' | 'ordinary' | 'recovery' | 'absent') {
  const home = join(root, 'home');
  const project = join(root, 'project');
  const market = join(root, 'source');
  const plugin = join(home, 'plugins/cache/local/sample/1.0.0');
  const manifest = join(plugin, '.mcp.json');
  const config = join(home, 'config.toml');
  const gate = join(root, 'gate');
  const json = JSON.stringify;
  const initial = mode === 'recovery' ? 'offline' : 'plugA';
  const pluginConfig = (marker: string) =>
    json({
      mcpServers: {
        plug: {
          command: process.execPath,
          args: [fixture, 'plug', gate],
          env: { PROBE_MARKER: marker },
        },
      },
    });
  await mkdir(project);
  await mkdir(join(market, '.agents/plugins'), { recursive: true });
  await writeFile(
    join(market, '.agents/plugins/marketplace.json'),
    json({
      name: 'local',
      interface: { displayName: 'Local' },
      plugins: [
        {
          name: 'sample',
          source: { source: 'local', path: './plugins/sample' },
          policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
          category: 'Productivity',
        },
      ],
    }),
  );
  for (const dir of [plugin, join(market, 'plugins/sample')]) {
    await mkdir(join(dir, '.codex-plugin'), { recursive: true });
    await writeFile(
      join(dir, '.codex-plugin/plugin.json'),
      json({
        name: 'sample',
        version: '1.0.0',
        description: 'Local fixture',
        mcpServers: './.mcp.json',
      }),
    );
    await writeFile(join(dir, '.mcp.json'), pluginConfig(initial));
  }
  let held = false;
  let release!: () => void;
  const resume = new Promise<void>((done) => {
    release = done;
  });
  let responses = 0;
  const model = createServer(async (req, res) => {
    let body = '';
    for await (const b of req) body += b;
    if (!req.url?.endsWith('/responses')) {
      res.writeHead(404).end();
      return;
    }
    const { input, text } = JSON.parse(body);
    const title = JSON.stringify(text ?? {}).includes('"title"');
    const id = String(++responses);
    const item = {
      id: 'msg_' + id,
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [
        { type: 'output_text', text: title ? '{"title":"Example"}' : 'ok', annotations: [] },
      ],
    };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type: string, data: object) =>
      res.write('event: ' + type + '\ndata: ' + json({ type, ...data }) + '\n\n');
    send('response.created', { response: { id: 'resp_' + id } });
    if (!title && !held && json(input).includes('HOLD')) {
      held = true;
      await resume;
    }
    send('response.output_item.done', { output_index: 0, item });
    send('response.completed', {
      response: {
        id: 'resp_' + id,
        status: 'completed',
        output: [item],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
      },
    });
    res.end();
  });
  model.listen(0, '127.0.0.1');
  await once(model, 'listening');
  try {
    const addr = model.address();
    assert(addr && typeof addr !== 'string');
    const configure = (marker: string) =>
      writeFile(
        config,
        [
          'model = "gpt-6.1-sol"',
          'model_provider = "loop"',
          'sandbox_mode = "read-only"',
          'approval_policy = "on-request"',
          'web_search = "disabled"',
          'check_for_update_on_startup = false',
          'cli_auth_credentials_store = "file"',
          'mcp_oauth_credentials_store = "file"',
          '[analytics]',
          'enabled=false',
          '[feedback]',
          'enabled=false',
          '[features]',
          'plugins=true',
          'apps=false',
          'memories=false',
          'shell_snapshot=false',
          '[model_providers.loop]',
          'name="loop"',
          'base_url="http://127.0.0.1:' + addr.port + '/v1"',
          'wire_api="responses"',
          'requires_openai_auth=false',
          'request_max_retries=0',
          'stream_max_retries=0',
          '[projects.' + json(project) + ']',
          'trust_level="trusted"',
          '[marketplaces.local]',
          'source_type="local"',
          'source=' + json(market),
          '[plugins."sample@local"]',
          'enabled=true',
          '[mcp_servers.std]',
          'command=' + json(process.execPath),
          'args=' + json([fixture, marker, gate]),
          '[mcp_servers.other]',
          'command=' + json(process.execPath),
          'args=' + json([fixture, 'other', gate]),
          '',
        ].join('\n'),
      );
    if (mode !== 'absent') await configure('stdA');
    const child = spawn(executable, ['app-server', '--listen', 'stdio://'], {
      cwd: project,
      env: {
        HOME: root,
        CODEX_HOME: home,
        TMPDIR: root,
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        LANG: 'en_US.UTF-8',
      },
    });
    child.stderr.resume();
    const closed = once(child, 'close');
    const rpc = new RpcTransport(child.stdin, child.stdout, { timeoutMs: 15000 });
    const completed = new Map<string, string>();
    rpc.on('notification', (event: RpcNotification) => {
      if (event.method === 'turn/completed') {
        const { turn } = event.params as TurnCompletedNotification;
        completed.set(turn.id, turn.status);
      }
    });
    rpc.on(
      'request',
      (request: { id: string | number }) =>
        void rpc.reject(request.id, -32601, 'Unexpected server request'),
    );
    const start = async () =>
      (await rpc.request<ThreadStartResponse>('thread/start', { cwd: project })).thread.id;
    const turn = async (threadId: string, text: string) =>
      (
        await rpc.request<TurnStartResponse>('turn/start', {
          threadId,
          input: [{ type: 'text', text, text_elements: [] }],
        })
      ).turn.id;
    const finish = async (id: string) => {
      await until(() => completed.has(id), 'turn completion');
      assert.equal(completed.get(id), 'completed');
    };
    const inspect = async (threadId: string, server: string, hold = false) => {
      const result = await rpc.request<McpServerToolCallResponse>('mcpServer/tool/call', {
        threadId,
        server,
        tool: 'inspect',
        arguments: { hold },
      });
      assert(!result.isError);
      const block = result.content[0] as { text?: string };
      assert(block?.text);
      return block.text;
    };
    const check = async (threadId: string, updated: boolean) => {
      const standard = await inspect(threadId, 'std');
      assert.match(standard, updated && mode === 'ordinary' ? /^stdB-\d+$/ : /^stdA-\d+$/);
      const other = await inspect(threadId, 'other');
      assert.match(other, /^other-\d+$/);
      if (!updated && mode === 'recovery') {
        await assert.rejects(inspect(threadId, 'plug'));
      } else {
        const marker = await inspect(threadId, 'plug');
        assert.match(marker, updated && mode !== 'ordinary' ? /^plugB-\d+$/ : /^plugA-\d+$/);
      }
      const { data } = await rpc.request<ListMcpServerStatusResponse>('mcpServerStatus/list', {
        threadId,
        detail: 'toolsAndAuthOnly',
      });
      for (const name of ['std', 'plug', 'other']) {
        const expected =
          name === 'plug' && mode === 'recovery' && !updated ? 'failed' : 'connected';
        assert.equal(data.find((s) => s.name === name)?.runtimeStatus, expected, name + ' status');
      }
      return other;
    };
    try {
      await rpc.request('initialize', {
        clientInfo: { name: 'covro_probe', version: '1.0.0' },
        capabilities: { experimentalApi: true },
      });
      await rpc.notify('initialized');
      const reload = async () => {
        await rpc.request('config/batchWrite', { edits: [], reloadUserConfig: false });
        await rpc.request('config/mcpServer/reload', undefined);
      };
      if (mode === 'absent') {
        assert(!existsSync(config));
        await reload();
        assert(!existsSync(config), 'Reload created a user config');
        return;
      }
      const a = await start(),
        b = await start();
      const aOther = await check(a, false),
        bOther = await check(b, false);
      const running = await turn(a, 'HOLD');
      await until(() => held, 'active request');
      const changing = mode === 'ordinary' ? 'std' : 'plug';
      const previous = mode === 'recovery' ? null : await inspect(a, changing);
      // Handle early tool failure while we wait for the fixture to enter its gate.
      const inFlight = previous
        ? inspect(a, changing, true).then(
            (value) => ({ value }),
            (error: unknown) => ({ error }),
          )
        : null;
      if (inFlight) {
        await until(() => existsSync(gate), 'active MCP call');
      }
      if (mode === 'ordinary') await configure('stdB');
      else await writeFile(manifest, pluginConfig('plugB'));
      const before = [snapshot(config), snapshot(manifest)];
      await reload();
      await writeFile(gate + '.release', 'ok');
      if (inFlight) assert.deepEqual(await inFlight, { value: previous });
      assert.equal(await check(b, true), bOther);
      await finish(await turn(b, 'continue'));
      assert.equal(await check(a, true), aOther);
      await check(await start(), true);
      assert(!completed.has(running), 'Existing turn ended before release');
      release();
      await finish(running);
      await finish(await turn(a, 'continue'));
      assert.equal(await check(a, true), aOther);
      assert.deepEqual([snapshot(config), snapshot(manifest)], before);
      assert.equal(child.exitCode, null);
    } finally {
      release();
      child.stdin.end();
      const timer = setTimeout(() => child.kill(), 2000);
      try {
        await closed;
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    model.close();
    model.closeAllConnections();
  }
}

for (const mode of ['plugin', 'ordinary', 'recovery', 'absent'] as const) {
  const root = await mkdtemp(join(tmpdir(), 'covro-reload-'));
  try {
    await verify(root, mode);
    console.log('PASS', version, mode);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
