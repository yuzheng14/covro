import type { ToolTurnSettings } from '../codex/types.js';
import type { RestartRun } from '../shared/service-restart.js';
import type { ApiError, ItemView } from '../shared/types.js';

export interface RestartContinuation {
  operationId: string;
  threadId: string;
  turnId: string;
  rootTurnId: string;
  workspaceKey: string;
  settings: ToolTurnSettings;
}

export interface ManagedRestartReceipt {
  run: RestartRun;
  source: RestartContinuation;
  continuation?: {
    status: 'pending' | 'started' | 'failed' | 'unknown';
    turnId?: string;
    error?: ApiError;
  };
}

export interface ManagedRestartController {
  scheduleManaged(
    id: string,
    threadId: string,
    source: () => RestartContinuation,
  ): Promise<ManagedRestartReceipt>;
}

export const restartResultTool = 'covro_restart';

export function matchesRestartResult(item: ItemView, operationId: string) {
  if (item.type !== 'functionCallOutput') return false;
  const detail = item.details as
    { name?: string; namespace?: unknown; output?: unknown } | undefined;
  if (
    detail?.name !== restartResultTool ||
    detail.namespace !== null ||
    typeof detail.output !== 'string'
  )
    return false;
  try {
    const output = JSON.parse(detail.output);
    return output?.state === 'succeeded' && output.operationId === operationId;
  } catch {
    return false;
  }
}
