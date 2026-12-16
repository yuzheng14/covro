// A local stdio server whose tool identifies the config and process that handled the call.
import console from 'node:console';
import process from 'node:process';
import { existsSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const [, , name, gate] = process.argv;
const marker = process.env.PROBE_MARKER ?? name;
if (marker === 'offline') process.exit(1);
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result;
  if (method === 'initialize') {
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: marker, version: '1.0.0' },
    };
  } else if (method === 'tools/list') {
    result = {
      tools: [
        {
          name: 'inspect',
          description: 'Return the instance marker',
          inputSchema: { type: 'object', properties: { hold: { type: 'boolean' } } },
        },
      ],
    };
  } else if (method === 'tools/call' && params.name === 'inspect') {
    if (params.arguments?.hold) {
      writeFileSync(gate, 'started');
      const deadline = Date.now() + 20000;
      while (!existsSync(gate + '.release')) {
        if (Date.now() >= deadline) process.exit(2);
        await delay(20);
      }
    }
    result = { content: [{ type: 'text', text: marker + '-' + process.pid }] };
  } else {
    console.log(
      JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unsupported' } }),
    );
    continue;
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
}
