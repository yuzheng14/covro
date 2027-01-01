import { isDeepStrictEqual } from 'node:util';
import type { ThreadItem } from './generated/v2/ThreadItem.js';

export const MANAGED_MCP_TOKEN_ENV = 'COVRO_MANAGED_MCP_TOKEN';

export const managedSessionToolNames = [
  'list_loops',
  'create_loop',
  'update_loop',
  'create_session',
  'create_project',
  'list_models',
  'list_sessions',
  'send_session_message',
  'notify_user',
  'archive_session',
  'unarchive_session',
  'rename_session',
  'reload_mcp_config',
  'schedule_restart',
  'get_effective_instructions',
  'set_instance_instructions',
  'set_session_instructions',
  'set_team_instructions',
  'create_team',
  'list_teams',
  'list_team_members',
  'add_team_member',
  'remove_team_member',
  'set_team_member_role',
  'set_team_member_resident',
  'list_team_tasks',
  'create_team_task',
  'update_team_task',
  'publish_team_result',
  'dispatch_team_task',
  'set_team_result_audience',
  'set_team_waiting_audience',
  'answer_team_internal_question',
  'list_team_inbox',
  'submit_team_request',
  'handle_team_inbox',
] as const;
export type ManagedSessionTool = (typeof managedSessionToolNames)[number];

type LiveCall = {
  threadId: string;
  turnId: string;
  tool: string;
  arguments: unknown;
};

/** Only notifications from the current app-server stdio connection can populate this registry. */
export class ManagedMcpCalls {
  private readonly calls = new Map<string, LiveCall>();

  observe(server: string, threadId: string, turnId: string, item: ThreadItem, started: boolean) {
    if (
      item.type !== 'mcpToolCall' ||
      item.server !== server ||
      !managedSessionToolNames.some((tool) => tool === item.tool)
    )
      return;
    const key = JSON.stringify([threadId, item.id]);
    if (!started) {
      this.calls.delete(key);
      return;
    }
    // Bound storage to small, currently executing managed tool calls.
    const args = item.arguments ?? {};
    // Full evidence and escaped 100k-character prompts can approach the request limit.
    const limit =
      item.tool === 'create_session' ||
      item.tool === 'create_team_task' ||
      item.tool === 'update_team_task'
        ? 512 * 1024
        : item.tool === 'publish_team_result'
          ? 256 * 1024
          : item.tool.endsWith('_instructions')
            ? 64 * 1024
            : 32_768;
    if (JSON.stringify(args).length > limit) return;
    if (this.calls.size >= 256) this.calls.delete(this.calls.keys().next().value!);
    this.calls.set(key, { threadId, turnId, tool: item.tool, arguments: args });
  }

  match(
    threadId: string,
    callId: string,
    tool: ManagedSessionTool,
    args: unknown,
  ): string | undefined {
    const call = this.calls.get(JSON.stringify([threadId, callId]));
    if (call?.tool === tool && isDeepStrictEqual(call.arguments, args)) return call.turnId;
  }

  finishTurn(threadId: string, turnId: string) {
    for (const [key, call] of this.calls)
      if (call.threadId === threadId && call.turnId === turnId) this.calls.delete(key);
  }

  clear() {
    this.calls.clear();
  }
}

/** Runtime-only configuration for the Covro-owned app-server child. Never writes user TOML. */
export function managedMcpArguments(value: string, name: string, authenticated = false): string[] {
  const url = new URL(value);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    !url.port ||
    url.pathname !== '/mcp' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^covro_[a-z0-9_]+$/.test(name)
  )
    throw new Error('Managed MCP must use a loopback HTTP /mcp endpoint');
  const credential = authenticated ? `,bearer_token_env_var="${MANAGED_MCP_TOKEN_ENV}"` : '';
  return ['-c', `mcp_servers.${name}={url=${JSON.stringify(url.href)},enabled=true${credential}}`];
}
