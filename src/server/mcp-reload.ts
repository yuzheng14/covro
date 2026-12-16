import { randomUUID } from 'node:crypto';
import type { CodexClient } from '../codex/types.js';
import type { McpReloadReceipt } from '../codex/mcp-reload.js';
import { CodexError } from '../codex/transport.js';
import type { Logger } from '../logging/logger.js';
import { withLogContext } from '../logging/context.js';
import { errorFields } from '../logging/fields.js';
import type { McpReloadResult } from '../shared/mcp-reload.js';

type Reload = {
  epoch: string;
  operationId: string;
  receipt: Promise<McpReloadReceipt | McpReloadResult>;
  checks: Map<string, Promise<McpReloadResult>>;
  callers: number;
};

function failure(error: unknown): McpReloadResult['status'] {
  if (error instanceof CodexError) {
    if (error.code === 'PROTOCOL_INCOMPATIBLE' || error.rpcCode === -32601) return 'unsupported';
    if (error.code === 'RESULT_UNKNOWN' || error.code === 'RPC_TIMEOUT') return 'timeout';
  }
  return 'failed';
}

/** One refresh per instance and epoch, including callers arriving during verification. */
export class McpReloadService {
  private active?: Reload;
  readonly pending = new Set<Promise<McpReloadResult>>();

  constructor(
    private readonly codex: CodexClient,
    private readonly logger: Logger,
  ) {}

  async reload(threadId?: string) {
    const epoch = this.codex.epoch;
    const current = this.active?.epoch === epoch ? this.active : undefined;
    const operationId = current?.operationId ?? randomUUID();
    return withLogContext({ operationId, codexEpoch: epoch, threadId }, async () => {
      const started = performance.now();
      const run: Reload =
        current ??
        (this.active = {
          epoch,
          operationId,
          callers: 0,
          checks: new Map(),
          receipt: this.refresh(),
        });
      run.callers++;
      if (current) this.logger.info('mcp_reload.joined');
      const pending = this.result(run, threadId);
      this.pending.add(pending);
      try {
        const result = await pending;
        this.logger[
          result.status === 'reloaded' || result.status === 'unverified' ? 'info' : 'warn'
        ]('mcp_reload.completed', {
          outcome: result.status,
          count: result.servers.length,
          durationMs: Math.round(performance.now() - started),
        });
        return result;
      } finally {
        this.pending.delete(pending);
        if (--run.callers === 0) {
          if (run === this.active) this.active = undefined;
          const receipt = await run.receipt;
          if ('close' in receipt) receipt.close();
        }
      }
    });
  }

  private async refresh(): Promise<McpReloadReceipt | McpReloadResult> {
    this.logger.info('mcp_reload.started');
    try {
      if (!this.codex.reloadMcpConfig)
        throw new CodexError('PROTOCOL_INCOMPATIBLE', 'MCP reload is unavailable');
      const receipt = await this.codex.reloadMcpConfig();
      this.logger.info('mcp_reload.accepted');
      return receipt;
    } catch (error) {
      this.logger.warn('mcp_reload.failed', errorFields(error));
      return { status: failure(error), servers: [] };
    }
  }

  private async result(run: Reload, threadId?: string): Promise<McpReloadResult> {
    const receipt = await run.receipt;
    if ('status' in receipt) return receipt;
    const unverified: McpReloadResult = { status: 'unverified', servers: [] };
    const stale = () => !this.codex.ready || this.codex.epoch !== run.epoch;
    if (!threadId || stale()) return unverified;
    try {
      let check = run.checks.get(threadId);
      if (!check) {
        check = receipt.verify(threadId);
        run.checks.set(threadId, check);
      }
      const result = await check;
      return stale() ? unverified : result;
    } catch (error) {
      this.logger.warn('mcp_reload.verification_failed', errorFields(error));
      return unverified;
    }
  }
}
