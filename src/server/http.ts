import { instructionRoutes } from './instruction-routes.js';
import { SVG_TYPE } from '../shared/images.js';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LoginGateway } from './login/gateway.js';
import { passwordModeRoutes } from './login/mode.js';
import { loginRoutes } from './login/routes.js';
import { delegatedDecisionSchema } from './delegations.js';
import { teamRoutes } from './teams/http.js';
import { saveGlobalDefaultsSchema } from '../shared/global-defaults.js';
import { randomUUID } from 'node:crypto';
import { nullLogger, type Logger } from '../logging/logger.js';
import { errorFields } from '../logging/fields.js';
import { withLogContext } from '../logging/context.js';
import type { RestartController } from '../shared/service-restart.js';
import type { BackupController } from '../shared/backups.js';
import { backupIdSchema } from '../shared/backups.js';
import { backupRequestSchema } from '../backups/manager.js';
import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { serveStatic } from '@hono/node-server/serve-static';
import { upgradeWebSocket, type HttpBindings } from '@hono/node-server';
import type { ZodType } from 'zod';
import { ZodError } from 'zod';
import { AppError } from '../shared/errors.js';
import * as schemas from '../shared/validation.js';
import type { Operation } from '../shared/types.js';
import type { AppConfig } from './config.js';
import { ConfigStore } from './config-store.js';
import { projectPathPreview, resolveProjectPath } from './project-paths.js';
import { attachmentId, attachmentOwner, uploadHeader } from './attachments.js';
import {
  isAttachmentUpload,
  createAuthenticator,
  createRequestValidator,
  type Authenticator,
  type Identity,
} from './auth.js';
import type { GatewayService } from './service.js';
import { socketHandlers } from './websocket.js';
import { z } from 'zod';
import { releaseChannels, type UpdateController } from '../shared/updates.js';
import { settingsSchema, updateRequestSchema } from '../updates/manager.js';
import { releaseNotesQuery } from '../updates/release-notes.js';
import { createGithubQuerySettings } from '../updates/github-query-settings.js';
import { startShellSchema } from '../shared/shell.js';
import type { PreviewProxy } from './preview/proxy.js';
import { visualizationCsp, visualizationDocument } from './visualization.js';
import { FileViews, streamFile } from './media-files.js';
import { mediaErrorHeader, mediaProbeReason } from '../shared/file-preview.js';

const mediaKinds = ['video', 'audio'] as const;
const mediaRoute = (kind: (typeof mediaKinds)[number]) => `/api/threads/:threadId/${kind}` as const;

export interface HttpDependencies {
  logger?: Logger;
  config: AppConfig;
  configuration?: ConfigStore;
  service: GatewayService;
  staticDir: string;
  instanceId?: string;
  authenticate?: Authenticator;
  login?: LoginGateway;
  updates?: UpdateController;
  backups?: BackupController;
  restart?: RestartController;
  preview?: PreviewProxy;
}
export function createApp({
  config,
  configuration = new ConfigStore(config),
  service,
  staticDir,
  instanceId,
  login,
  authenticate = createAuthenticator(config, undefined, login),
  updates,
  backups,
  restart,
  preview,
  logger = nullLogger,
}: HttpDependencies) {
  const app = new Hono<{
    Bindings: HttpBindings;
    Variables: { identity: Identity; operationId?: string; outputBytes?: number };
  }>();
  app.use('*', async (c, next) => {
    const requestId = randomUUID();
    c.header('X-Request-Id', requestId);
    if (c.req.path.startsWith('/api/')) c.header('X-Covro-Auth-Mode', config.auth.mode);
    const started = performance.now();
    await withLogContext({ requestId }, async () => {
      try {
        await next();
      } finally {
        const route = c.req.routePath;
        const status = c.res.status;
        logger[
          status >= 500
            ? 'error'
            : status === 499 && route === '/api/files/search'
              ? 'debug'
              : status >= 400
                ? 'warn'
                : route === '/api/health' ||
                    route === '/api/files/search' ||
                    route === '/api/teams/page' ||
                    route.includes('account') ||
                    c.req.method === 'GET'
                  ? 'debug'
                  : 'info'
        ]('http.completed', {
          requestId,
          operationId: c.get('operationId'),
          outputBytes: c.get('outputBytes'),
          method: c.req.method,
          route,
          status,
          durationMs: Math.round(performance.now() - started),
        });
      }
    });
  });
  app.onError((error, c) => {
    const failure =
      error instanceof AppError
        ? error
        : error instanceof ZodError || error instanceof SyntaxError
          ? new AppError('VALIDATION_FAILED', 'Invalid request data', 400)
          : new AppError('INTERNAL_ERROR', 'An internal error occurred', 500);
    logger[
      failure.code === 'FILE_SEARCH_CANCELLED' && c.req.routePath === '/api/files/search'
        ? 'debug'
        : failure.status >= 500
          ? 'error'
          : 'warn'
    ]('http.failed', {
      ...errorFields(error),
      status: failure.status,
      operationId: c.get('operationId'),
      route: c.req.routePath,
      method: c.req.method,
    });
    if (c.req.method === 'HEAD') {
      const kind = mediaKinds.find((kind) => c.req.routePath === mediaRoute(kind));
      if (kind && mediaProbeReason(kind, failure.status, failure.code))
        c.header(mediaErrorHeader, failure.code);
    }
    return c.json({ error: failure.toJSON(c.get('operationId')) }, failure.status as 400);
  });
  app.get('/api/health', (c) => c.json({ ok: true }));
  app.all('/preview/*', async (c, next) => {
    if (!preview)
      throw new AppError('PREVIEW_DISABLED', 'Development preview proxy is disabled', 403);
    if (c.req.header('upgrade')?.toLowerCase() === 'websocket') {
      const events = await preview.websocket(c.req.raw, c.env.incoming);
      return upgradeWebSocket(() => events)(c, next);
    }
    return preview.handle(c.req.raw);
  });
  const site = staticSite(staticDir, config.auth.mode === 'password');
  if (config.auth.mode === 'password' && login) {
    const validate = createRequestValidator(config);
    app.use('/api/auth/*', async (c, next) => {
      validate(c.req.raw);
      await next();
    });
    app.route('/api/auth', loginRoutes(login));
    // Only the static app is public. Never fall through to an API on a miss.
    app.get('*', (c, next) => {
      if (/^\/(?:api|ws)(?:\/|$)/.test(c.req.path)) return next();
      validate(c.req.raw);
      return site.fetch(c.req.raw);
    });
  }
  app.use('*', async (c, next) => {
    c.set('identity', await authenticate(c.req.raw, c.req.path === '/ws'));
    await next();
  });
  app.use('/api/*', (c, next) => {
    if (isAttachmentUpload(c.req.raw)) return next();
    if (/^\/api\/threads\/[^/]+\/(turns|steer)$/.test(c.req.path)) return next();
    return bodyLimit({
      maxSize: 512 * 1024,
      onError: () => {
        throw new AppError('BODY_TOO_LARGE', 'Request body exceeds limit', 413);
      },
    })(c, next);
  });
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) return next();
    if (c.req.path === '/api/updates/check') {
      if (service.isInMaintenance()) throw service.maintenanceError();
      return next();
    }
    if (c.req.path === '/api/service-restart' || c.req.path === '/api/service-restart/cancel')
      return next();
    if (
      service.isInMaintenance() &&
      !c.req.path.startsWith('/api/updates') &&
      !c.req.path.startsWith('/api/backups')
    )
      throw service.maintenanceError();
    if (restart) await service.trackHttpMutation(next);
    else await next();
  });
  if (preview) {
    app.get('/api/preview/settings', (c) => c.json(preview.configuration()));
    app.post('/api/preview/settings', async (c) =>
      c.json(await preview.configure(await c.req.json())),
    );
    app.get('/api/threads/:id/preview', async (c) =>
      c.json({
        settings: preview.configuration(),
        ...(await preview.discovery.snapshot(schemas.idSchema.parse(c.req.param('id')))),
      }),
    );
    app.post('/api/preview/services/:id/open', async (c) => {
      const opened = await preview.open(
        schemas.idSchema.parse(c.req.param('id')),
        c.get('identity'),
        c.req.header('origin'),
      );
      if (login) {
        const resource = preview.resourceCookie(opened.url);
        if (resource) c.header('Set-Cookie', resource);
      }
      return c.json(opened);
    });
  }
  if (backups) {
    app.get('/api/backups', async (c) => c.json(await backups.status()));
    app.post('/api/backups', async (c) =>
      c.json(await backups.start(backupRequestSchema.parse(await c.req.json())), 202),
    );
    app.post('/api/backups/:id/cancel', async (c) =>
      c.json(await backups.cancel(backupIdSchema.parse(c.req.param('id')))),
    );
    app.post('/api/backups/:id/verify', async (c) =>
      c.json(await backups.verify(backupIdSchema.parse(c.req.param('id')))),
    );
  }
  if (updates) {
    const githubQuery = createGithubQuerySettings(config.dataDir);
    app.get('/api/updates/github-query', async (c) => c.json(await githubQuery.settings()));
    app.post('/api/updates/github-query', async (c) =>
      c.json(await githubQuery.configure(await c.req.json())),
    );
    app.get('/api/updates/github-query/probe', async (c) => c.json(await githubQuery.probe()));
    app.get('/api/updates/release-notes', async (c) => {
      const { version, refresh } = releaseNotesQuery.parse(c.req.query());
      return c.json(await githubQuery.releaseNotes(version, refresh === '1'));
    });
    app.get('/api/updates', async (c) => c.json(await updates.status()));
    app.post('/api/updates/check', async (c) => {
      const input = z
        .object({ channel: z.enum(releaseChannels).optional() })
        .strict()
        .parse(await c.req.json());
      return c.json(await updates.check(input.channel));
    });
    app.post('/api/updates/settings', async (c) =>
      c.json(await updates.configure(settingsSchema.parse(await c.req.json()))),
    );
    if (updates.cancel)
      app.post('/api/updates/cancel', async (c) => {
        const { id } = z
          .object({ id: z.uuid() })
          .strict()
          .parse(await c.req.json());
        return c.json(await updates.cancel!(id));
      });
    app.post('/api/updates/run', async (c) =>
      c.json(await updates.start(updateRequestSchema.parse(await c.req.json())), 202),
    );
  }
  const id = (value: string) => schemas.idSchema.parse(value);
  const parse = async <T>(
    c: { req: { json: () => Promise<unknown> }; set: (key: 'operationId', value: string) => void },
    schema: ZodType<T>,
  ): Promise<T> => {
    const value: unknown = await c.req.json();
    if (
      value &&
      typeof value === 'object' &&
      'clientOperationId' in value &&
      typeof value.clientOperationId === 'string'
    )
      c.set('operationId', value.clientOperationId);
    return schema.parse(value);
  };
  app.get('/api/service-restart', (c) =>
    c.json(restart?.status() ?? { supported: false, blockers: [] }),
  );
  app.post('/api/service-restart', async (c) => {
    if (!restart?.status().supported)
      throw new AppError('RESTART_UNAVAILABLE', 'Restart requires the Covro CLI service', 409);
    const input = await parse(c, schemas.operationSchema.extend({ afterId: z.uuid().nullable() }));
    const operation = await service.requestRestart(input, () => restart.start(input));
    return c.json(operation, 202);
  });
  app.post('/api/service-restart/cancel', async (c) => {
    if (!restart) throw new AppError('RESTART_UNAVAILABLE', 'Restart is unavailable', 409);
    const { id } = z
      .object({ id: z.uuid() })
      .strict()
      .parse(await c.req.json());
    return c.json(await restart.cancel(id));
  });
  const status = (op: Operation) =>
    op.status === 'dispatching' || op.status === 'accepted' ? (202 as const) : (200 as const);
  app.route('/api', instructionRoutes(service.instructions));
  app.route(
    '/api/teams',
    teamRoutes(
      service.teams,
      (members) => service.approvalReferences(members),
      (members, approvals) => service.teamRequestReferences(members, approvals),
    ),
  );
  app.get('/api/settings/preview-access', (c) => c.json(service.previewAccess.snapshot()));
  app.post('/api/settings/preview-access', async (c) =>
    c.json(await service.savePreviewAccess(await c.req.json())),
  );
  if (config.auth.mode !== 'cloudflare-access')
    app.route(
      '/api/settings/password-mode',
      passwordModeRoutes(config, configuration, logger, login, restart),
    );
  app.get('/api/project-path', (c) => {
    const input = z
      .object({
        path: z.string().max(4096).default(''),
        directory: z
          .string()
          .max(255)
          .refine((value) => !/[\\/\0]/.test(value) && value !== '.' && value !== '..')
          .optional(),
      })
      .parse({ path: c.req.query('path'), directory: c.req.query('directory') });
    return c.json(projectPathPreview(input.path.trim(), configuration.workDir, input.directory));
  });
  app.use('/api/config*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.get('/api/config', async (c) => c.json(await configuration.snapshot()));
  app.post('/api/config', async (c) => c.json(await configuration.save(await c.req.json())));
  app.post('/api/config/import', async (c) =>
    c.json(await configuration.previewImport(await c.req.json())),
  );
  app.get('/api/config/export', async (c) => {
    c.header('Content-Disposition', 'attachment; filename="codex-web-config.json"');
    return c.json(await configuration.export());
  });
  app.get('/api/history-cache-context', async (c) => {
    const identity = c.get('identity');
    if (config.auth.mode !== 'local' && !identity.subject)
      throw new AppError('UNAUTHENTICATED', '无法确认缓存所属用户', 401);
    const projects = await service.listProjects();
    // A restart, user change or project/permission change creates a new namespace.
    // The subject is hashed on the server and is never exposed to browser storage.
    const scope = createHash('sha256')
      .update(
        JSON.stringify([
          service.events.serverEpoch,
          service.getSystem().codexEpoch,
          config.auth.mode,
          identity.subject ?? 'local',
          projects.map((project) => [project.id, project.rootPath, project.available]),
        ]),
      )
      .digest('hex');
    const preferenceScope = instanceId
      ? createHash('sha256')
          .update(JSON.stringify([instanceId, config.auth, identity.subject ?? 'local']))
          .digest('hex')
      : undefined;
    return c.json({ scope, preferenceScope });
  });
  app.post('/api/skills/list', async (c) =>
    c.json(await service.listSkills(schemas.skillsQuerySchema.parse(await c.req.json()))),
  );
  app.post('/api/files/search', async (c) =>
    c.json(
      await service.searchFiles(
        schemas.fileSearchQuerySchema.parse(await c.req.json()),
        c.req.raw.signal,
      ),
    ),
  );
  app.get('/api/system', (c) => c.json(service.getSystem()));
  app.get('/api/account/usage', async (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(await service.refreshAccountUsage());
  });
  app.get('/api/shell', (c) =>
    c.json(
      service.shell.snapshot(
        c.req.query('epoch'),
        z.coerce
          .number()
          .int()
          .min(0)
          .max(Number.MAX_SAFE_INTEGER)
          .default(0)
          .parse(c.req.query('after')),
      ),
    ),
  );
  app.post('/api/projects/:projectId/shell', async (c) => {
    const op = await service.startShell(
      id(c.req.param('projectId')),
      await parse(c, startShellSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/shell', async (c) => {
    const op = await service.startThreadShell(
      id(c.req.param('threadId')),
      await parse(c, startShellSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/shell/:commandId/interrupt', async (c) => {
    const op = await service.interruptShell(
      id(c.req.param('commandId')),
      await parse(c, schemas.operationSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/system/compatibility/confirm', async (c) => {
    const op = await service.confirmCompatibility(
      await parse(c, schemas.confirmCompatibilitySchema),
    );
    return c.json(op, status(op));
  });
  app.get('/api/projects', (c) => c.json(service.projectSnapshot()));
  app.get('/api/projects/:projectId/diff', async (c) =>
    c.json(await service.getProjectDiff(id(c.req.param('projectId')))),
  );
  app.get('/api/threads/:threadId/diff', async (c) =>
    c.json(await service.getThreadDiff(id(c.req.param('threadId')))),
  );
  app.get('/api/projects/:projectId/github-repository', async (c) =>
    c.json(await service.getProjectGithubRepository(id(c.req.param('projectId')))),
  );
  app.get('/api/threads/:threadId/github-repository', async (c) =>
    c.json(await service.getThreadGithubRepository(id(c.req.param('threadId')))),
  );
  app.get('/api/unassigned/runtime-settings', async (c) =>
    c.json(await service.readRuntimeSettings(null)),
  );
  app.post('/api/unassigned/model-defaults', async (c) => {
    const op = await service.saveModelDefaults(
      null,
      await parse(c, schemas.saveModelDefaultsSchema),
    );
    return c.json(op, status(op));
  });
  app.get('/api/unassigned/threads', async (c) =>
    c.json(
      await service.listThreadSummaries(
        null,
        c.req.query('cursor') === undefined
          ? undefined
          : schemas.cursorSchema.parse(c.req.query('cursor')),
        schemas.archivedQuerySchema.parse(c.req.query('archived')),
      ),
    ),
  );
  app.post('/api/unassigned/threads', async (c) => {
    const op = await service.createThread(null, await parse(c, schemas.createThreadSchema));
    return c.json(op, status(op));
  });
  app.get('/api/project-clones', (c) => c.json({ data: service.projectClones.list() }));
  app.post('/api/project-clones', async (c) =>
    c.json(
      service.cloneProject(await parse(c, schemas.cloneProjectSchema), (path) =>
        resolveProjectPath(path, configuration.workDir),
      ),
      202,
    ),
  );
  app.get('/api/project-clones/:cloneId', (c) =>
    c.json(service.projectClones.get(id(c.req.param('cloneId')))),
  );
  app.post('/api/project-clones/:cloneId/cancel', async (c) => {
    await parse(c, schemas.removeProjectSchema);
    return c.json(service.projectClones.cancel(id(c.req.param('cloneId'))));
  });
  app.post('/api/project-clones/:cloneId/register', async (c) => {
    await parse(c, schemas.removeProjectSchema);
    return c.json(service.registerProjectClone(id(c.req.param('cloneId'))));
  });
  app.post('/api/projects/reorder', async (c) =>
    c.json(service.reorderProjects(await parse(c, schemas.reorderProjectsSchema))),
  );
  app.post('/api/settings/mcp/reload', async (c) => {
    const input = z
      .strictObject({ threadId: schemas.idSchema.regex(/^[a-zA-Z0-9_-]+$/).optional() })
      .parse(await c.req.json());
    return c.json(await service.reloadMcpConfig(input));
  });
  app.get('/api/settings/defaults', async (c) => c.json(await service.readGlobalDefaults()));
  app.post('/api/settings/defaults', async (c) => {
    return c.json(await service.saveGlobalDefaults(await parse(c, saveGlobalDefaultsSchema)));
  });
  app.get('/api/projects/:projectId/runtime-settings', async (c) =>
    c.json(await service.readRuntimeSettings(id(c.req.param('projectId')))),
  );
  app.post('/api/projects/:projectId/model-defaults', async (c) => {
    const op = await service.saveModelDefaults(
      id(c.req.param('projectId')),
      await parse(c, schemas.saveModelDefaultsSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/projects', async (c) => {
    const input = await parse(c, schemas.createProjectSchema);
    return c.json(
      service.addProject({ ...input, path: resolveProjectPath(input.path, configuration.workDir) }),
    );
  });
  app.get('/api/instructions/global', async (c) => c.json(await service.readGlobalInstructions()));
  app.post('/api/instructions/global', async (c) => {
    const input = z
      .object({
        content: z.string().max(256 * 1024),
        revision: z.string().regex(/^(missing|[a-f0-9]{64})$/),
      })
      .strict()
      .parse(await c.req.json());
    return c.json(await service.saveGlobalInstructions(input));
  });
  app.post('/api/projects/:projectId/rename', async (c) =>
    c.json(
      service.renameProject(
        id(c.req.param('projectId')),
        await parse(c, schemas.renameProjectSchema),
      ),
    ),
  );
  app.post('/api/projects/:projectId/remove', async (c) => {
    await parse(c, schemas.removeProjectSchema);
    return c.json(service.removeProject(id(c.req.param('projectId'))));
  });
  app.get('/api/projects/:projectId/threads', async (c) =>
    c.json(
      await service.listThreadSummaries(
        id(c.req.param('projectId')),
        c.req.query('cursor') === undefined
          ? undefined
          : schemas.cursorSchema.parse(c.req.query('cursor')),
        schemas.archivedQuerySchema.parse(c.req.query('archived')),
      ),
    ),
  );
  app.get('/api/threads', async (c) =>
    c.json(
      await service.listThreads(
        id(c.req.query('projectId') ?? ''),
        c.req.query('cursor') === undefined
          ? undefined
          : schemas.cursorSchema.parse(c.req.query('cursor')),
        schemas.archivedQuerySchema.parse(c.req.query('archived')),
      ),
    ),
  );
  app.post('/api/threads/:threadId/archive', async (c) => {
    return c.json(
      await service.setThreadArchived(
        id(c.req.param('threadId')),
        await parse(c, schemas.archiveThreadSchema),
      ),
    );
  });
  app.post('/api/threads/:threadId/notifications', async (c) => {
    const { enabled } = z
      .object({ enabled: z.boolean() })
      .strict()
      .parse(await c.req.json());
    service.setThreadNotifications(id(c.req.param('threadId')), enabled);
    return c.json({ enabled });
  });
  app.post('/api/threads/:threadId/pin', async (c) => {
    const { pinned } = await parse(c, z.strictObject({ pinned: z.boolean() }));
    return c.json(await service.setThreadPinned(id(c.req.param('threadId')), pinned));
  });
  app.post('/api/threads/:threadId/unread', async (c) => {
    await parse(c, z.strictObject({}));
    return c.json(await service.changeThreadReadState(id(c.req.param('threadId')), 'unread'));
  });
  app.post('/api/threads/:threadId/completion-read', async (c) => {
    const receipt = await parse(
      c,
      z.union([
        z.strictObject({ turnId: schemas.idSchema, unreadMarkId: z.uuid().optional() }),
        z.strictObject({ turnId: z.null(), unreadMarkId: z.uuid() }),
      ]),
    );
    return c.json(await service.changeThreadReadState(id(c.req.param('threadId')), receipt));
  });
  app.get('/api/threads/:threadId', async (c) =>
    c.json(await service.getThread(id(c.req.param('threadId')))),
  );
  app.get('/api/threads/:threadId/history', async (c) =>
    c.json(await service.getThreadHistory(id(c.req.param('threadId')), c.req.query('cursor'))),
  );
  app.get('/api/threads/:threadId/turns/:turnId/items/:itemId', async (c) =>
    c.json(
      await service.getThreadItem(
        id(c.req.param('threadId')),
        id(c.req.param('turnId')),
        id(c.req.param('itemId')),
        z
          .string()
          .regex(/^(0|[1-9]\d*)$/)
          .transform(Number)
          .pipe(z.int().nonnegative())
          .optional()
          .parse(c.req.query('image')),
      ),
    ),
  );
  app.get('/api/threads/:threadId/turns/:turnId/changes', async (c) =>
    c.json(
      await service.getThreadChanges(
        id(c.req.param('threadId')),
        id(c.req.param('turnId')),
        c.req.query('itemId') === undefined ? undefined : id(c.req.query('itemId')!),
      ),
    ),
  );
  app.get('/api/threads/:threadId/questions', async (c) =>
    c.json(
      await service.getPendingQuestions(
        id(c.req.param('threadId')),
        c.req.query('cursor'),
        c.req.query('retry') === 'true',
      ),
    ),
  );
  app.get('/api/threads/:threadId/questions/location', async (c) =>
    c.json(
      await service.locateQuestion(id(c.req.param('threadId')), {
        kind: c.req.query('kind'),
        id: c.req.query('target'),
        turnId: c.req.query('turn'),
        questionId: c.req.query('question'),
        verify: c.req.query('verify') === 'true',
      }),
    ),
  );
  app.get('/api/threads/:threadId/snapshot', async (c) => {
    const started = performance.now();
    const snapshot = await service.getThreadSnapshot(id(c.req.param('threadId')));
    const elapsed = Math.round(performance.now() - started);
    const body = JSON.stringify(snapshot);
    c.set('outputBytes', Buffer.byteLength(body));
    c.header('Server-Timing', `snapshot;dur=${elapsed}`);
    return c.body(body, 200, { 'Content-Type': 'application/json' });
  });
  app.get('/api/threads/:threadId/attention', (c) =>
    c.json(service.getThreadAttention(id(c.req.param('threadId')))),
  );
  app.get('/api/threads/:threadId/metadata', async (c) =>
    c.json(await service.getThreadMetadata(id(c.req.param('threadId')))),
  );
  app.get('/api/threads/:threadId/export', async (c) => {
    const exported = await service.exportThread(id(c.req.param('threadId')));
    c.header('Content-Type', 'text/markdown; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="${exported.filename}"`);
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Export-Completeness', exported.partial ? 'partial' : 'saved-history');
    return c.body(exported.markdown);
  });
  app.put('/api/attachments/:id', async (c) => {
    const attachment = await service.attachments.upload(
      attachmentId.parse(c.req.param('id')),
      uploadHeader(c.req.header('X-Covro-Attachment')),
      c.req.raw,
    );
    return c.json(attachment, 201);
  });
  app.post('/api/attachments/:id/renew', async (c) => {
    const { owner, creationId } = z
      .strictObject({ owner: attachmentOwner, creationId: z.uuid().optional() })
      .parse(await c.req.json());
    return c.json(
      service.attachments.renew(attachmentId.parse(c.req.param('id')), owner, creationId),
    );
  });
  app.delete('/api/attachments/:id', async (c) => {
    const { owner } = z.strictObject({ owner: attachmentOwner }).parse(await c.req.json());
    service.attachments.remove(attachmentId.parse(c.req.param('id')), owner);
    return c.body(null, 204);
  });
  app.get('/api/threads/:threadId/attachments/:id', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    const media = await service.attachments.open(
      id(c.req.param('threadId')),
      attachmentId.parse(c.req.param('id')),
    );
    const { body, status, headers } = await streamFile(
      media,
      c.req.raw,
      c.req.query('download') === '1' ? { logger } : undefined,
    );
    return c.newResponse(body, status, headers);
  });
  app.get('/api/threads/:threadId/images', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    c.header('Content-Security-Policy', "default-src 'none'; sandbox");
    const image = await service.getThreadImage(id(c.req.param('threadId')), c.req.query('path'));
    // A direct visit must never open a local SVG as a document on the app origin.
    if (image.contentType === SVG_TYPE) c.header('Content-Disposition', 'attachment');
    // Hash the validated bytes so same-size overwrites with preserved mtimes also invalidate.
    const etag = `"${createHash('sha256').update(image.bytes).digest('hex')}"`;
    c.header('Cache-Control', 'private, no-cache');
    c.header('ETag', etag);
    const ifNoneMatch = c.req.header('If-None-Match');
    if (
      ifNoneMatch === '*' ||
      ifNoneMatch?.split(',').some((tag) => tag.trim().replace(/^W\//, '') === etag)
    )
      return c.body(null, 304);
    return c.body(image.bytes, 200, {
      'Content-Type': image.contentType,
      'Content-Length': String(image.bytes.length),
    });
  });
  // A click probes the path once. The browser then requests the same file as an attachment.
  const downloads = new FileViews();
  app.get('/api/threads/:threadId/download', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    const threadId = id(c.req.param('threadId'));
    const view = z
      .string()
      .regex(/^[a-f0-9]{32}$/)
      .parse(c.req.query('view'));
    const file = await service.openThreadDownload(threadId, c.req.query('path'));
    await downloads.check(file, threadId, view, c.req.method !== 'HEAD');
    const { body, status, headers } = await streamFile(file, c.req.raw, { logger });
    return c.newResponse(body, status, headers);
  });
  const mediaPreviews = new FileViews();
  for (const kind of mediaKinds) {
    app.get(mediaRoute(kind), async (c) => {
      c.header('Cache-Control', 'private, no-store');
      c.header('X-Content-Type-Options', 'nosniff');
      c.header('Cross-Origin-Resource-Policy', 'same-origin');
      const threadId = id(c.req.param('threadId'));
      const path = c.req.query('path');
      const media =
        kind === 'audio'
          ? await service.openThreadAudio(threadId, path)
          : await service.openThreadVideo(threadId, path);
      const download = c.req.query('download') === '1';
      await mediaPreviews.check(media, threadId, c.req.query('view'), download);
      const { body, status, headers } = await streamFile(
        media,
        c.req.raw,
        download ? { logger } : undefined,
      );
      return c.newResponse(body, status, headers);
    });
  }
  app.get('/api/threads/:threadId/markdown', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    return c.json(
      await service.getThreadMarkdown(id(c.req.param('threadId')), c.req.query('path')),
    );
  });
  app.get('/api/threads/:threadId/text', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    return c.json(await service.getThreadText(id(c.req.param('threadId')), c.req.query('path')));
  });
  app.get('/api/threads/:threadId/json', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    return c.json(await service.getThreadJson(id(c.req.param('threadId')), c.req.query('path')));
  });
  app.get('/api/threads/:threadId/visualization', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Content-Security-Policy', visualizationCsp);
    try {
      const content = await service.getThreadVisualization(
        id(c.req.param('threadId')),
        c.req.query('path'),
      );
      return c.html(visualizationDocument(content));
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      return c.html(visualizationDocument(), error.status as 400);
    }
  });
  app.get('/api/operations/:operationId', (c) =>
    c.json(service.getOperation(id(c.req.param('operationId')))),
  );
  app.post('/api/projects/:projectId/threads', async (c) => {
    const op = await service.createThread(
      id(c.req.param('projectId')),
      await parse(c, schemas.createThreadSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/resume', async (c) => {
    const op = await service.resumeThread(
      id(c.req.param('threadId')),
      await parse(c, schemas.resumeThreadSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/fork', async (c) => {
    const op = await service.forkThread(
      id(c.req.param('threadId')),
      await parse(c, schemas.forkThreadSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/continue-in-project', async (c) => {
    const op = await service.continueInProject(
      id(c.req.param('threadId')),
      await parse(c, schemas.continueInProjectSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/rename', async (c) => {
    const op = await service.renameThread(
      id(c.req.param('threadId')),
      await parse(c, schemas.renameThreadSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/live-settings', async (c) => {
    const op = await service.updateLiveSettings(
      id(c.req.param('threadId')),
      await parse(c, schemas.updateLiveSettingsSchema),
    );
    return c.json(op, status(op));
  });
  app.get('/api/loop-tasks', async (c) => c.json(await service.listLoopTasks()));
  app.get('/api/threads/:threadId/loops', async (c) =>
    c.json(await service.listSessionLoops(id(c.req.param('threadId')))),
  );
  app.post('/api/threads/:threadId/loops', async (c) =>
    c.json(
      await service.createSessionLoop(
        id(c.req.param('threadId')),
        await parse(c, schemas.createSessionLoopSchema),
      ),
    ),
  );
  app.post('/api/threads/:threadId/loops/:loopId', async (c) =>
    c.json(
      await service.controlSessionLoop(
        id(c.req.param('threadId')),
        id(c.req.param('loopId')),
        await parse(c, schemas.mutateSessionLoopSchema),
      ),
    ),
  );
  app.post('/api/threads/:threadId/interrupted-messages/:messageId/delete', async (c) => {
    const { turnId } = await parse(c, z.object({ turnId: schemas.idSchema }).strict());
    await service.dismissInterruptedMessage(
      id(c.req.param('threadId')),
      z.uuid().parse(c.req.param('messageId')),
      turnId,
    );
    return c.json({ deleted: true });
  });
  app.post('/api/threads/:threadId/failed-messages/:messageId/delete', (c) => {
    service.deleteFailedMessage(
      id(c.req.param('threadId')),
      z.uuid().parse(c.req.param('messageId')),
    );
    return c.json({ deleted: true });
  });
  app.post('/api/threads/:threadId/turns', async (c) => {
    const op = await service.startTurn(
      id(c.req.param('threadId')),
      await parse(c, schemas.startTurnSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/retry', async (c) => {
    const op = await service.retryTurn(
      id(c.req.param('threadId')),
      await parse(c, schemas.retryTurnSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/retry/cancel', async (c) => {
    const op = await service.cancelCapacityRetry(
      id(c.req.param('threadId')),
      await parse(c, schemas.interruptSchema),
    );
    return c.json(op, status(op));
  });
  app.get('/api/threads/:threadId/goal', async (c) =>
    c.json(await service.getGoal(id(c.req.param('threadId')))),
  );
  app.post('/api/threads/:threadId/goal', async (c) => {
    const op = await service.mutateGoal(
      id(c.req.param('threadId')),
      await parse(c, schemas.goalMutationSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/recap', async (c) => {
    const op = await service.recapThread(
      id(c.req.param('threadId')),
      await parse(c, schemas.recapSchema),
    );
    return c.json(op, status(op));
  });
  app.get('/api/threads/:threadId/denials', async (c) =>
    c.json(await service.getGuardianDenials(id(c.req.param('threadId')))),
  );
  app.post('/api/threads/:threadId/approve', async (c) => {
    const op = await service.approveGuardianDenial(
      id(c.req.param('threadId')),
      await parse(c, schemas.approveDenialSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/review', async (c) => {
    const op = await service.startReview(
      id(c.req.param('threadId')),
      await parse(c, schemas.startReviewSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/steer', async (c) => {
    const op = await service.steer(
      id(c.req.param('threadId')),
      await parse(c, schemas.steerSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/compact', async (c) => {
    const op = await service.compactThread(
      id(c.req.param('threadId')),
      await parse(c, schemas.operationSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/interrupt', async (c) => {
    const op = await service.interrupt(
      id(c.req.param('threadId')),
      await parse(c, schemas.interruptSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/threads/:threadId/questions/dismiss', async (c) => {
    const op = await service.dismissQuestions(
      id(c.req.param('threadId')),
      await parse(c, schemas.dismissQuestionsSchema),
    );
    return c.json(op, status(op));
  });
  app.get('/api/threads/:threadId/delegations', (c) =>
    c.json(
      service.getDelegations(
        id(c.req.param('threadId')),
        z.uuid().optional().parse(c.req.query('creationId')),
      ),
    ),
  );
  app.post('/api/threads/:threadId/delegations', async (c) => {
    const identity = c.get('identity');
    let revoked = false;
    const stop = identity.onRevoked?.(() => {
      revoked = true;
    });
    try {
      const input = await parse(c, delegatedDecisionSchema);
      const op = await service.decideDelegation(id(c.req.param('threadId')), input, () => {
        if (revoked || (identity.expiresAt !== undefined && Date.now() >= identity.expiresAt))
          throw new AppError('AUTH_REQUIRED', 'Sign in again.', 401);
      });
      return c.json(op, status(op));
    } finally {
      stop?.();
    }
  });
  app.get('/api/approvals', (c) =>
    c.json(
      service.pendingApprovals(
        schemas.idSchema.parse(c.req.query('scope')),
        z.enum(['counts', 'current', 'all']).default('counts').parse(c.req.query('view')),
        schemas.idSchema.optional().parse(c.req.query('actionId')),
        schemas.idSchema.optional().parse(c.req.query('source')),
      ),
    ),
  );
  app.post('/api/actions/:actionId/resolve', async (c) => {
    const op = await service.resolveAction(
      id(c.req.param('actionId')),
      await parse(c, schemas.resolveActionSchema),
    );
    return c.json(op, status(op));
  });
  app.post('/api/operations/:operationId/reconcile', async (c) => {
    const op = await service.reconcileOperation(
      id(c.req.param('operationId')),
      await parse(c, schemas.reconcileSchema),
    );
    return c.json(op, status(op));
  });
  app.get(
    '/ws',
    upgradeWebSocket((c) =>
      socketHandlers(
        service,
        config,
        c.get('identity'),
        c.req.query('overview') === '1',
        logger.child({ component: 'websocket' }),
      ),
    ),
  );
  app.all('/api/*', () => {
    throw new AppError('NOT_FOUND', 'API route not found', 404);
  });
  app.all('/api', () => {
    throw new AppError('NOT_FOUND', 'API route not found', 404);
  });
  app.all('/ws/*', () => {
    throw new AppError('NOT_FOUND', 'WebSocket route not found', 404);
  });
  app.route('/', site);
  return app;
}

function staticSite(staticDir: string, password: boolean) {
  const site = new Hono();
  site.use('*', async (c, next) => {
    if (!c.req.path.startsWith('/assets/')) c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'same-origin');
    c.header(
      'Content-Security-Policy',
      // Remote Markdown images load directly in the browser, including HTTPS redirects.
      // Draft audio and video use object URLs. Only same-origin files play after submission.
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    await next();
  });
  if (password) {
    site.get('*', async (c, next) => {
      const path = c.req.path;
      if (
        path !== '/' &&
        path !== '/index.html' &&
        (!c.req.header('accept')?.includes('text/html') || /\.[^/]+$/.test(path))
      )
        return next();
      const html = await readFile(join(staticDir, 'index.html'), 'utf8');
      return c.html(html.replace('<head>', '<head><meta name="covro-auth" content="password">'));
    });
  }
  site.get('*', serveStatic({ root: staticDir }));
  site.get('*', async (c, next) => {
    if (!c.req.header('accept')?.includes('text/html') || /\.[^/]+$/.test(c.req.path))
      return c.json({ error: { code: 'NOT_FOUND', message: 'Resource not found' } }, 404);
    return serveStatic({ path: `${staticDir}/index.html` })(c, next);
  });
  site.notFound((c) =>
    c.json({ error: { code: 'NOT_FOUND', message: 'Resource not found' } }, 404),
  );
  return site;
}
