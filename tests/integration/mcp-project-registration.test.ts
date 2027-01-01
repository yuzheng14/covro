import {
  chmodSync,
  existsSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { AppError } from '../../src/shared/errors.js';
import type { ServerMessage } from '../../src/shared/types.js';
import { operations } from '../../src/server/db/schema.js';
import { ProjectRegistry } from '../../src/server/projects.js';
import { operationId } from './domain-helpers.js';
import { setupManaged } from './managed-mcp-helpers.js';

function projectReceipt(result: Record<string, unknown>) {
  return result.structuredContent as {
    project_id: string;
    operation_id: string;
    name: string;
    path: string;
  };
}

it('registers an existing directory, updates the sidebar and supports a separate session creation', async () => {
  const config: { workDir?: string } = {};
  const { directory, codex, service, client, managed, call, records } = await setupManaged({
    workDir: () => config.workDir,
  });
  config.workDir = directory;
  const canonical = realpathSync(
    mkdirSync(join(directory, 'private-repository'), { recursive: true })!,
  );
  const name = 'Private project name';
  const creations = codex.creates;
  const starts = codex.starts;
  const overview: ServerMessage[] = [];
  service.subscribeOverview((event) => overview.push(event));

  expect((await client.listTools()).tools.map((tool) => tool.name)).not.toContain('create_project');
  const tool = (await managed.listTools()).tools.find((item) => item.name === 'create_project');
  expect(tool).toMatchObject({
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    inputSchema: { required: ['path'], additionalProperties: false },
  });

  const result = await call('create_project', {
    path: '  private-repository  ',
    name: '  ' + name + '  ',
  });
  const project = projectReceipt(result);
  expect(project).toMatchObject({
    status: 'acknowledged',
    project_id: expect.any(String),
    operation_id: expect.any(String),
    request_key: expect.any(String),
    name,
    path: canonical,
  });
  expect(project).not.toHaveProperty('thread_id');
  expect(codex).toMatchObject({ creates: creations, starts });
  expect(
    overview.filter((event) => event.type === 'event' && event.kind === 'projects'),
  ).toMatchObject([
    {
      payload: expect.arrayContaining([
        expect.objectContaining({ id: project.project_id, canonicalRoot: canonical, name }),
      ]),
    },
  ]);
  expect(
    (await client.callTool({ name: 'list_projects', arguments: {} })).structuredContent,
  ).toMatchObject({
    projects: expect.arrayContaining([
      { project_id: project.project_id, path: canonical, name, available: true },
    ]),
  });

  const session = await call('create_session', {
    project_id: project.project_id,
    prompt: 'Start a separate task',
  });
  expect(session.structuredContent).toMatchObject({
    status: 'acknowledged',
    stage: 'submitted',
    project_id: project.project_id,
    thread_id: expect.any(String),
  });
  expect(
    codex.threads.get((session.structuredContent as { thread_id: string }).thread_id)?.cwd,
  ).toBe(canonical);
  expect(codex).toMatchObject({ creates: creations + 1, starts: starts + 1 });
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'operation.acknowledged',
      kind: 'project.create',
      operationId: project.operation_id,
    }),
  );
  expect(JSON.stringify(records)).not.toMatch(/private-repository|Private project name/);
});

it('reuses a canonical ID across aliases, concurrent calls, Web adds and durable receipt replays', async () => {
  const { directory, service, call, other, db, store } = await setupManaged({
    persistProjects: true,
  });
  const path = mkdirSync(join(directory, 'repository'), { recursive: true })!;
  const alias = join(directory, 'alias');
  symlinkSync(path, alias, 'junction');
  const web = service.addProject({ path, name: 'Original' });
  const args = { path: alias, name: 'Ignored', request_key: operationId() };
  const [first, second, simultaneousReplay] = await Promise.all([
    call('create_project', args),
    call('create_project', { path, name: 'Also ignored' }, other),
    call('create_project', args),
  ]);
  for (const result of [first, second, simultaneousReplay]) {
    expect(result.structuredContent).toMatchObject({
      project_id: web.id,
      name: 'Original',
      path: realpathSync(path),
    });
  }
  expect(simultaneousReplay).toEqual(first);
  expect(new ProjectRegistry([], db.database).list()).toHaveLength(2);
  expect(store.get(projectReceipt(first).operation_id)).toMatchObject({
    state: 'acknowledged',
    projectId: web.id,
  });
  expect(await call('create_project', { ...args, name: 'Changed' })).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'OPERATION_CONFLICT' } },
  });
  expect(() => service.addProject({ path: alias })).toThrow(
    expect.objectContaining({ code: 'PROJECT_EXISTS' }),
  );
  service.removeProject(web.id);
  expect(await call('create_project', args)).toEqual(first);
  expect(service.listProjects().map(({ id }) => id)).not.toContain(web.id);
  const restored = await call('create_project', { path: alias, name: 'Do not rename' });
  expect(restored.structuredContent).toMatchObject({ project_id: web.id, name: 'Original' });
  expect(new ProjectRegistry([], db.database).list()).toHaveLength(2);

  const fresh = mkdirSync(join(directory, 'fresh'), { recursive: true })!;
  const freshAlias = join(directory, 'fresh-alias');
  symlinkSync(fresh, freshAlias, 'junction');
  const freshResults = await Promise.all([
    call('create_project', { path: fresh, name: 'A' }),
    call('create_project', { path: freshAlias, name: 'B' }, other),
  ]);
  const saved = projectReceipt(freshResults[0]!);
  expect(freshResults[1]!.structuredContent).toMatchObject({
    project_id: saved.project_id,
    name: saved.name,
    path: saved.path,
  });
  expect(new ProjectRegistry([], db.database).list()).toHaveLength(3);
});

it('rejects invalid, inaccessible, managed and clone-reserved paths without leaving records', async () => {
  const { directory, service, call, codex, db, records, startSession } = await setupManaged({
    persistProjects: true,
    withUnassigned: true,
  });
  const fresh = join(directory, 'missing');
  const file = join(directory, 'not-a-directory');
  writeFileSync(file, 'test');
  const denied = mkdirSync(join(directory, 'inaccessible'), { recursive: true })!;
  const reserved = mkdirSync(join(directory, 'reserved'), { recursive: true })!;
  const unassigned = await startSession(null);
  const unassignedPath = codex.threads.get(unassigned.threadId)!.cwd;
  const starts = codex.starts;
  const initial = db.database.select().from(operations).all();
  const check = async (path: string, code: string) =>
    expect(await call('create_project', { path })).toMatchObject({
      isError: true,
      structuredContent: { error: { code } },
    });

  await check('relative-without-work-dir', 'INVALID_PROJECT_PATH');
  await check(fresh, 'PROJECT_UNAVAILABLE');
  await check(file, 'PROJECT_UNAVAILABLE');
  await check(unassignedPath, 'PROJECT_OWNERSHIP');
  if (process.getuid && process.getuid() !== 0) {
    chmodSync(denied, 0);
    try {
      await check(denied, 'PROJECT_UNAVAILABLE');
    } finally {
      chmodSync(denied, 0o700);
    }
  }
  const checkClone = vi
    .spyOn(service.projectClones, 'assertIdlePath')
    .mockImplementationOnce(() => {
      throw new AppError('CLONE_IN_PROGRESS', 'Clone owns this directory', 409);
    });
  await check(reserved, 'CLONE_IN_PROGRESS');
  expect(checkClone).toHaveBeenCalledWith(reserved);

  expect(existsSync(fresh)).toBe(false);
  expect(codex.starts).toBe(starts);
  expect(service.listProjects()).toHaveLength(1);
  expect(new ProjectRegistry([], db.database).list()).toHaveLength(1);
  expect(db.database.select().from(operations).all()).toEqual(initial);
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'mcp.project_create_rejected',
      errorCode: 'CLONE_IN_PROGRESS',
    }),
  );
  expect(JSON.stringify(records)).not.toContain(reserved);
});

it('requires the matching live call and rechecks it immediately before committing', async () => {
  const { managed, client, observe, session, directory, service, codex, db, call } =
    await setupManaged({
      persistProjects: true,
    });
  const path = mkdirSync(join(directory, 'unconfirmed'), { recursive: true })!;
  const initial = db.database.select().from(operations).all();
  const args = { path, request_key: operationId() };
  const callId = operationId();
  const request = {
    name: 'create_project',
    arguments: args,
    _meta: { threadId: session.threadId, callId },
  };
  expect(await client.callTool(request)).toMatchObject({ isError: true });
  observe(session, callId, 'create_project', { ...args, name: 'Different arguments' });
  expect(await managed.callTool(request)).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  observe(session, callId, 'create_project', args, { started: false });
  expect(await managed.callTool(request)).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  vi.spyOn(service.projectClones, 'assertIdlePath').mockImplementationOnce(() => {
    codex.complete(session.threadId, session.turnId);
  });
  expect(await call('create_project', args)).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  expect(service.listProjects()).toHaveLength(1);
  expect(new ProjectRegistry([], db.database).list()).toHaveLength(1);
  expect(db.database.select().from(operations).all()).toEqual(initial);
});

it('rolls back the registration if writing its receipt fails', async () => {
  const { directory, service, call, db, store, records } = await setupManaged({
    persistProjects: true,
  });
  const path = mkdirSync(join(directory, 'rollback'), { recursive: true })!;
  const args = { path, request_key: operationId() };
  vi.spyOn(store, 'accept').mockImplementationOnce(() => {
    throw new Error('Private fixture storage error');
  });
  expect(await call('create_project', args)).toMatchObject({
    isError: true,
    structuredContent: { error: { code: 'INTERNAL_ERROR' } },
  });
  expect(service.listProjects()).toHaveLength(1);
  expect(new ProjectRegistry([], db.database).list()).toHaveLength(1);
  expect(JSON.stringify(records)).not.toContain('Private fixture storage error');
  expect((await call('create_project', args)).structuredContent).toMatchObject({
    status: 'acknowledged',
    path: realpathSync(path),
  });
});
