import type { McpReloadResult, McpReloadServerState } from '../../shared/mcp-reload';
import { HttpError } from './api';

const results = {
  reloaded: 'settings:mcp_reloaded',
  unverified: 'settings:mcp_unverified',
  partial: 'settings:mcp_partial',
  failed: 'settings:mcp_failed',
  timeout: 'settings:mcp_timeout',
  unsupported: 'settings:mcp_unsupported',
} satisfies Record<McpReloadResult['status'], string>;

export const serverLabels = {
  connected: 'settings:mcp_server_connected',
  starting: 'settings:mcp_server_starting',
  notStarted: 'settings:mcp_server_notStarted',
  authenticationRequired: 'settings:mcp_server_authenticationRequired',
  failed: 'settings:mcp_server_failed',
  cancelled: 'settings:mcp_server_cancelled',
  disabled: 'settings:mcp_server_disabled',
  unknown: 'settings:mcp_server_unknown',
} satisfies Record<McpReloadServerState, string>;

// Mirror the adapter's display boundary even for malformed or older gateway replies.
function displayName(name: unknown) {
  if (typeof name !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(name)) return;
  if (/^(?:covro_|sk-|gh[pousr]_|github_pat_|eyJ)|[a-f0-9]{24}/i.test(name)) return;
  return name;
}

// A receipt can confirm the request without confirming a single connection.
export function reloadReceipt(result: McpReloadResult, threadId?: string) {
  if (
    typeof result?.status !== 'string' ||
    !Object.hasOwn(results, result.status) ||
    !Array.isArray(result.servers)
  )
    return { message: 'settings:mcp_missing', servers: [] };
  const servers = threadId
    ? result.servers.map((server) => ({
        name: displayName(server?.name),
        status:
          typeof server?.status === 'string' && Object.hasOwn(serverLabels, server.status)
            ? server.status
            : 'unknown',
      }))
    : [];
  const status = result.status === 'reloaded' && !servers.length ? 'unverified' : result.status;
  return { message: results[status], servers };
}

// Keep diagnostics and upstream error text out of component state and the page.
export function reloadError(error: unknown) {
  if (error instanceof DOMException && error.name === 'TimeoutError') return results.timeout;
  if (error instanceof HttpError) {
    if (error.status === 403) return 'settings:mcp_forbidden';
    // HTML gateway failures on a POST can also carry the generic login-page code.
    if (error.status === 401) return 'errors:AUTH_REQUIRED';
    switch (error.problem.code) {
      case 'RESTART_MAINTENANCE':
        return 'settings:restart_phase_restarting';
      case 'COMPATIBILITY_CONFIRMATION_REQUIRED':
      case 'UPDATE_MAINTENANCE':
      case 'BACKUP_MAINTENANCE':
      case 'CODEX_UNAVAILABLE':
        return 'errors:' + error.problem.code;
    }
    if (error.status < 500 && error.status !== 408) return 'settings:mcp_rejected';
  }
  return 'settings:mcp_missing';
}
