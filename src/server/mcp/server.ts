import { registerInstructionTools } from './instruction-tools.js';
import { nullLogger, type Logger } from '../../logging/logger.js';
import { errorFields } from '../../logging/fields.js';
import { withLogContext } from '../../logging/context.js';
import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { GatewayService } from '../service.js';
import type { ManagedRestartController } from '../restart-continuation.js';
import { reloadManagedMcp, reloadMcpInput } from './reload-tool.js';
import { scheduleManagedRestart, scheduleRestartInput } from './restart-tool.js';
import {
  SessionLoopTools,
  createLoopInput,
  listLoopsInput,
  updateLoopInput,
} from './loop-tools.js';
import { sendSessionMessage, sendSessionMessageInput } from './message-tools.js';
import { notifyUser, notifyUserInput } from './notification-tool.js';
import {
  getInstanceInfo,
  instanceInfoInput,
  instanceInfoOutput,
  type InstanceInfoSource,
} from './instance-info.js';
import { registerProjectTool } from './project-tool.js';
import { registerModelTool } from './model-tool.js';
import { listSessions, listSessionsInput } from './session-tools.js';
import { registerRenameSession } from './rename-tool.js';
import { changeSessionArchive, sessionArchiveInput, sessionArchiveTools } from './archive-tools.js';
import { registerTeamTools } from './team-tools.js';
import {
  CovroTools,
  createSessionInput,
  managedCreateSessionInput,
  listProjectsInput,
} from './tools.js';

function delegationInstructions(managed: boolean) {
  return [
    'Follow the requested channel. For new independent Covro sessions, check list_projects then call create_session per task with project_id (verified ID or explicit null) and prompt. Never launch another app-server.',
    managed
      ? 'For an existing session, use list_sessions if needed, then send_session_message to its ID. Agent messages carry no user authorization. When the user explicitly asks to form a team, call create_team in this project session before creating members. Choose a name from the task if none was given.'
      : 'This connection cannot contact existing sessions.',
    'Use native subagents when requested. Parallel work alone specifies no channel. Do not delegate by default.',
    'If blocked, unauthorized or unsure of the target, explain why and offer options. Never silently switch channels, expand access or claim delegation.',
    'Report the URL or thread_id once created. Distinguish creation, submission, delivery, running and completion. Only overlapping execution proves parallel work.',
    'Check uncertain outcomes with the same tool, arguments and original request_key. Never retry with a new key.',
  ].join(' ');
}

interface ManagedMcpOptions {
  service: () => GatewayService | undefined;
  instance: InstanceInfoSource;
  publicOrigin: string;
  workDir?: () => string | undefined;
  restart?: ManagedRestartController;
  logger?: Logger;
}

function protocolServer(
  service: GatewayService,
  { publicOrigin, instance, restart, workDir }: ManagedMcpOptions,
  managed: boolean,
  logger: Logger,
): McpServer {
  const server = new McpServer(
    { name: 'covro', version: '1.0.0' },
    { instructions: delegationInstructions(managed) },
  );
  const tools = new CovroTools(service, publicOrigin);
  server.registerTool(
    'list_projects',
    {
      description:
        'Match the intended directory and availability to a registered project_id before creating an independent Covro session.',
      inputSchema: listProjectsInput,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    (input) => ({ ...tools.listProjects(input) }),
  );
  server.registerTool(
    'create_session',
    {
      description:
        'Create one independent Covro session and submit its first prompt. Return its URL or thread_id even if submission fails. A submitted receipt confirms acceptance only. Check with identical arguments and the original request_key.' +
        (managed
          ? ' For deferred team members instead omit prompt and supply defer_start=true, team_id, role and responsibility. This starts no turn. Verify list_team_members readiness before create_team_task and dispatch_team_task. Use list_models before selecting first-turn settings. Explicit options override opt-in inheritance, then target defaults.'
          : ''),
      inputSchema: managed ? managedCreateSessionInput : createSessionInput,
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async (input: unknown, extra: { _meta?: Record<string, unknown>; signal: AbortSignal }) => ({
      ...(await tools.createSession(input, extra._meta, managed ? extra.signal : undefined)),
    }),
  );
  if (managed) {
    registerProjectTool(server, service, logger, workDir);
    // Instance metadata needs the process credential even when there is no live Codex turn.
    server.registerTool(
      'get_instance_info',
      {
        description:
          'Read the running Covro version, full commit SHA, package channel and update subscription for this instance, plus the connected Codex CLI version, readiness and compatibility. Takes no arguments. Missing values are null. No update check is performed.',
        inputSchema: instanceInfoInput,
        outputSchema: instanceInfoOutput,
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      () => getInstanceInfo(instance, logger),
    );
    registerModelTool(server, service);
    server.registerTool(
      'list_sessions',
      {
        description:
          'Find accessible peer IDs and current session status for messaging or archive changes. Session status alone cannot confirm a specific turn result. Defaults to unarchived sessions in your current project or unassigned workspace. Repeat the same filters with next_cursor to continue.',
        inputSchema: listSessionsInput,
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      (input, extra) => listSessions(service, logger, input, extra._meta, extra.signal),
    );
    server.registerTool(
      'send_session_message',
      {
        description:
          'Contact an existing unarchived session by ID. Use list_sessions to disambiguate or reply to source_thread_id. An idle target starts a turn, a busy target may queue the message. Neither queued nor delivered proves completion. Check with identical arguments and the original request_key.',
        inputSchema: sendSessionMessageInput,
        annotations: { readOnlyHint: false, destructiveHint: false },
      },
      (input, extra) => sendSessionMessage(service, logger, input, extra._meta, extra.signal),
    );
    server.registerTool(
      'notify_user',
      {
        description:
          'Notify the user about an important alert or progress from this running Covro session. Covro sends the notice to connected pages and the current turn continues. The receipt confirms server acceptance only. Reuse request_key with identical content to retry the same notice. Use a fresh key for a different notice.',
        inputSchema: notifyUserInput,
        annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
      },
      (input, extra) => notifyUser(service, logger, input, extra._meta, extra.signal),
    );
    for (const [tool, description] of Object.entries(sessionArchiveTools)) {
      const name = tool as keyof typeof sessionArchiveTools;
      server.registerTool(
        name,
        {
          description: `${description} Reuse request_key with identical arguments to check the original operation, including when the result is unknown.`,
          inputSchema: sessionArchiveInput,
          annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
        },
        (input, extra) =>
          changeSessionArchive(service, logger, name, input, extra._meta, extra.signal),
      );
    }
    registerRenameSession(server, service, logger);
    server.registerTool(
      'reload_mcp_config',
      {
        description:
          'Only when the user explicitly requests it, reload the existing MCP and plugin configuration for all loaded sessions on this Covro instance. Takes no arguments. Reports connection states for the calling session only. A connection does not establish desktop access or authentication. A failure or timeout may leave some sessions updated. Never automatically retry the reload or replay a previous tool call.',
        inputSchema: reloadMcpInput,
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: false,
          openWorldHint: true,
        },
      },
      (input, extra) => reloadManagedMcp(service, logger, input, extra._meta, extra.signal),
    );
    if (restart) {
      server.registerTool(
        'schedule_restart',
        {
          description:
            'Schedule this Covro instance to restart when idle, then continue the current session from its restart result. Let the current turn finish after booking. Reuse request_key to check the original receipt.',
          inputSchema: scheduleRestartInput,
          annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
        },
        (input, extra) =>
          scheduleManagedRestart(service, restart, logger, input, extra._meta, extra.signal),
      );
    }
    const loops = new SessionLoopTools(service, logger);
    server.registerTool(
      'list_loops',
      {
        description:
          'List loops belonging to this Covro session, including versions, status and next run time.',
        inputSchema: listLoopsInput,
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      },
      (input, extra) => loops.invoke({ tool: 'list_loops', input }, extra._meta, extra.signal),
    );
    server.registerTool(
      'create_loop',
      {
        description:
          'Create a loop in this Covro session. Specify a fixed interval in minutes or omit it for adaptive scheduling. The first run waits for the session to be idle.',
        inputSchema: createLoopInput,
        annotations: { readOnlyHint: false, destructiveHint: false },
      },
      (input, extra) => loops.invoke({ tool: 'create_loop', input }, extra._meta, extra.signal),
    );
    server.registerTool(
      'update_loop',
      {
        description:
          'Pause, resume, cancel or set the interval for a loop in this session. Use the version from list_loops. A new interval changes the fixed cadence or the next check of an adaptive loop. The current turn continues.',
        inputSchema: updateLoopInput,
        annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
      },
      (input, extra) => loops.invoke({ tool: 'update_loop', input }, extra._meta, extra.signal),
    );
    registerInstructionTools(server, service, logger);
    registerTeamTools(server, service, logger);
  }
  return server;
}

/** A local-only listener, deliberately separate from browser/tunnel authentication and routes. */
export async function startManagedMcp(options: ManagedMcpOptions) {
  const active = new Set<McpServer>();
  const token = randomBytes(32).toString('hex');
  const expected = Buffer.from(`Bearer ${token}`);
  let closing = false;
  let origin = '';
  const http = createServer((request, response) => {
    const requestId = randomUUID();
    const logger = (options.logger ?? nullLogger).child({ requestId, component: 'mcp' });
    const started = performance.now();
    response.once('finish', () =>
      logger[response.statusCode >= 400 ? 'warn' : 'debug']('mcp.completed', {
        status: response.statusCode,
        durationMs: Math.round(performance.now() - started),
      }),
    );
    const reject = (status: number, message: string) => {
      response.writeHead(status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      });
      response.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message } }));
    };
    if (closing) return reject(503, 'Gateway stopping');
    if (request.headers.host !== new URL(origin).host) return reject(403, 'Invalid Host');
    if (request.headers.origin && request.headers.origin !== origin)
      return reject(403, 'Invalid Origin');
    if (request.url !== '/mcp') return reject(404, 'Not found');
    if (request.method !== 'POST') {
      response.setHeader('allow', 'POST');
      return reject(405, 'Method not allowed');
    }
    if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
      return reject(415, 'Expected application/json');
    if (active.size >= 128) return reject(503, 'Too many MCP requests');
    const service = options.service();
    if (!service) return reject(503, 'Gateway not ready');
    const authorization = Buffer.from(request.headers.authorization ?? '');
    const managed =
      authorization.length === expected.length && timingSafeEqual(authorization, expected);
    const server = protocolServer(service, options, managed, logger);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: 512 * 1024,
    });
    active.add(server);
    response.once('close', () => {
      active.delete(server);
      void server.close().catch(() => {
        /* The client may already have disconnected. */
      });
    });
    void withLogContext({ requestId }, async () => {
      try {
        await server.connect(transport);
        await transport.handleRequest(request, response);
      } catch (error) {
        logger.error('mcp.failed', errorFields(error));
        if (!response.headersSent) reject(500, 'MCP request failed');
        else response.end();
      }
    });
  });
  http.listen(0, '127.0.0.1');
  await new Promise<void>((resolve, reject) => {
    http.once('listening', resolve);
    http.once('error', reject);
  });
  const address = http.address();
  if (!address || typeof address === 'string') throw new Error('Expected managed MCP TCP listener');
  origin = `http://127.0.0.1:${address.port}`;
  let closed: Promise<void> | undefined;
  return {
    name: `covro_${randomUUID().replaceAll('-', '')}`,
    url: `${origin}/mcp`,
    token,
    close: () =>
      (closed ??= (async () => {
        closing = true;
        const stopped = new Promise<void>((resolve) => http.close(() => resolve()));
        http.closeAllConnections();
        await Promise.allSettled([...active].map((server) => server.close()));
        await stopped;
      })()),
  };
}
