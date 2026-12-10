import { setTimeout } from 'node:timers/promises';
import { z } from 'zod';
import type { ManagedSessionTool } from '../../codex/managed-mcp.js';
import { AppError } from '../../shared/errors.js';
import { idSchema } from '../../shared/validation.js';
import type { GatewayService } from '../service.js';

const metadata = z.object({ threadId: idSchema, callId: idSchema });

export async function requireManagedSession(
  service: GatewayService,
  meta: unknown,
  tool: ManagedSessionTool,
  input: unknown,
  signal: AbortSignal,
) {
  const parsed = metadata.safeParse(meta);
  if (parsed.success && !signal.aborted) {
    const { threadId, callId } = parsed.data;
    // HTTP can reach the listener before the owned stdio notification is delivered.
    for (const delay of [0, 25, 100, 250, 500]) {
      if (delay) await setTimeout(delay, undefined, { signal });
      const caller = service.managedSessionCaller(threadId, callId, tool, input);
      if (caller && !signal.aborted) return caller;
    }
  }
  throw new AppError(
    'MCP_SESSION_REQUIRED',
    'Call this tool from an active Covro-managed session',
    403,
  );
}
