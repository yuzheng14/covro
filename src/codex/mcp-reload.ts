import { setTimeout as delay } from 'node:timers/promises';
import type { McpReloadResult, McpReloadServerState } from '../shared/mcp-reload.js';
import type { McpServerStatus } from './generated/v2/McpServerStatus.js';
import type { McpServerStatusUpdatedNotification } from './generated/v2/McpServerStatusUpdatedNotification.js';
import type { ListMcpServerStatusResponse } from './generated/v2/ListMcpServerStatusResponse.js';
import { CodexError, type RpcNotification } from './transport.js';

export interface McpReloadReceipt {
  verify(threadId: string): Promise<McpReloadResult>;
  close(): void;
}

type Registration = Pick<McpServerStatus, 'name' | 'environmentId'>;
const key = (threadId: string, server: Registration) =>
  JSON.stringify([threadId, server.environmentId ?? null, server.name]);

// Only short server identifiers belong in a receipt. Never use serverInfo, endpoints,
// plugin IDs, environment IDs or the randomized name of the gateway itself.
function displayable(name: string) {
  return (
    typeof name === 'string' &&
    /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(name) &&
    !/^(?:covro_|sk-|gh[pousr]_|github_pat_|eyJ)|[a-f0-9]{24}/i.test(name)
  );
}

function state(server: McpServerStatus, startup?: McpReloadServerState): McpReloadServerState {
  const runtime = server.runtimeStatus;
  if (runtime === 'disabled') return runtime;
  if (
    runtime === 'authenticationRequired' ||
    startup === 'authenticationRequired' ||
    server.authStatus === 'notLoggedIn'
  )
    return 'authenticationRequired';
  // A cancelled event from the replaced process can arrive after the new one
  // is ready. Prefer the session's current runtime over unversioned events.
  if (
    runtime === 'failed' ||
    runtime === 'cancelled' ||
    runtime === 'notStarted' ||
    runtime === 'starting'
  )
    return runtime;
  if (server.toolsError != null) return 'failed';
  // A ready event or cached tool catalog alone cannot prove a live connection.
  return runtime === 'connected' ? 'connected' : (startup ?? 'unknown');
}

// Acknowledgement can precede startup by hundreds of milliseconds. Only
// repeat the read, within this request's verification deadline.
export async function checkMcpStartup(read: () => Promise<McpReloadResult>) {
  let result = await read();
  for (const ms of [200, 500]) {
    if (!result.servers.some((server) => server.status === 'starting')) break;
    await delay(ms);
    result = await read();
  }
  return result;
}

/** Observe only this reload window. Keep no native error text or tool inventory. */
export class McpReloadObservation {
  private readonly startup = new Map<string, McpReloadServerState>();
  readonly observe = (event: RpcNotification) => {
    if (event.method !== 'mcpServer/startupStatus/updated') return;
    const update = event.params as McpServerStatusUpdatedNotification;
    if (!update?.threadId || !displayable(update.name)) return;
    const id = key(update.threadId, update);
    if (update.status === 'ready') this.startup.delete(id);
    else if (update.failureReason === 'reauthenticationRequired')
      this.startup.set(id, 'authenticationRequired');
    else if (['starting', 'failed', 'cancelled'].includes(update.status))
      this.startup.set(id, update.status);
  };

  async read(
    threadId: string,
    managedName: string | undefined,
    request: (cursor: string | null) => Promise<ListMcpServerStatusResponse>,
  ): Promise<McpReloadResult> {
    const servers: McpReloadResult['servers'] = [];
    const seen = new Set<string>();
    let cursor: string | null = null;
    let incomplete = false;
    do {
      const page = await request(cursor);
      for (const server of page.data) {
        if (server.name === managedName) continue;
        if (!displayable(server.name)) {
          incomplete = true;
          continue;
        }
        servers.push({
          name: server.name,
          status: state(server, this.startup.get(key(threadId, server))),
        });
      }
      cursor = page.nextCursor;
      if (
        cursor !== null &&
        (typeof cursor !== 'string' || !cursor || seen.has(cursor) || seen.size >= 100)
      )
        throw new CodexError('PROTOCOL_ERROR', 'Invalid MCP inventory pagination');
      if (cursor) seen.add(cursor);
    } while (cursor);
    if (
      servers.some(({ status }) =>
        ['failed', 'cancelled', 'authenticationRequired'].includes(status),
      )
    )
      return { status: 'partial', servers };
    const active = servers.filter(({ status }) => status !== 'disabled');
    const verified =
      !incomplete && active.length > 0 && active.every(({ status }) => status === 'connected');
    return { status: verified ? 'reloaded' : 'unverified', servers };
  }
}
