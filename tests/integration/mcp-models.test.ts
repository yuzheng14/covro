import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { Model } from '../../src/codex/generated/v2/Model.js';
import { readModels } from '../../src/codex/models.js';
import type { RuntimeSettings } from '../../src/shared/types.js';
import { operationId, deferred } from './domain-helpers.js';
import { setupManaged, type ToolArguments } from './managed-mcp-helpers.js';

function snapshot(provider: string): RuntimeSettings {
  return {
    modelProvider: provider,
    model: null,
    reasoningEffort: null,
    writableRoots: ['/private/path'],
    approvalPolicy: 'never',
    modelCatalog: {
      provider,
      models: [
        {
          id: provider + '-model',
          name: 'Example',
          description: 'private description',
          reasoningEfforts: ['medium'],
        },
      ],
    },
  };
}

it('reads each target provider independently, including hidden entries and paged defaults', async () => {
  const { projects, directory, project, call, codex } = await setupManaged({
    withUnassigned: true,
  });
  const otherPath = join(directory, 'other');
  mkdirSync(otherPath);
  const other = projects.add({ path: otherPath });
  const original = [codex.creates, codex.starts];
  const pages: unknown[] = [];
  const model = {
    model: 'first',
    displayName: 'One',
    description: 'private description',
    hidden: false,
    supportedReasoningEfforts: [{ reasoningEffort: 'high' }],
    defaultReasoningEffort: 'high',
    serviceTiers: [{ id: 'priority' }],
    defaultServiceTier: 'priority',
    isDefault: true,
  } as Model;
  const models = await readModels(async (params) => {
    pages.push(params);
    return params.cursor
      ? { data: [{ ...model, model: 'last', isDefault: false }], nextCursor: null }
      : { data: [model, { ...model, model: 'hidden', hidden: true }], nextCursor: 'more' };
  }, 'one');
  expect(pages).toEqual([
    { modelProvider: 'one', limit: 100 },
    { modelProvider: 'one', limit: 100, cursor: 'more' },
  ]);
  vi.spyOn(codex, 'readRuntimeSettings').mockImplementation(async (cwd) => {
    if (cwd === realpathSync(project))
      return {
        ...snapshot('one'),
        model: 'last',
        reasoningEffort: 'high',
        serviceTier: null,
        modelCatalog: { provider: 'one', models },
      };
    expect(cwd).toBe(realpathSync(otherPath));
    return snapshot('two');
  });
  const a = await call('list_models', { project_id: 'project' });
  expect(a.structuredContent).toMatchObject({
    scope: 'project',
    provisional: false,
    project_id: 'project',
    configured: {
      model: 'last',
      reasoning_effort: 'high',
      service_tier_known: true,
      service_tier: null,
    },
    models: [
      {
        model: 'first',
        display_name: 'One',
        reasoning_efforts: ['high'],
        service_tiers: ['fast'],
        is_default: true,
        default_reasoning_effort: 'high',
        default_service_tier: 'fast',
      },
      { model: 'last', is_default: false },
    ],
  });
  expect(JSON.stringify(a)).not.toMatch(
    /hidden|private|writableRoots|approvalPolicy|modelProvider/,
  );
  const b = await call('list_models', { project_id: other.id });
  expect(b.structuredContent).toMatchObject({
    configured: { model: null, reasoning_effort: null, service_tier_known: false },
    models: [
      { model: 'two-model', service_tiers: null, is_default: null, default_reasoning_effort: null },
    ],
  });
  expect([codex.creates, codex.starts]).toEqual(original);
});

it('uses only existing directories for provisional unassigned models and distinguishes empty catalogs', async () => {
  const { directory, call, codex, managed, client } = await setupManaged({ withUnassigned: true });
  const root = join(directory, 'workspaces');
  const read = vi.spyOn(codex, 'readRuntimeSettings').mockResolvedValue({
    ...snapshot('global'),
    modelCatalog: { provider: 'global', models: [] },
  });
  expect((await managed.listTools()).tools.find((t) => t.name === 'list_models')).toMatchObject({
    annotations: { readOnlyHint: true },
    inputSchema: { required: ['project_id'], additionalProperties: false },
  });
  expect(
    await client.callTool({ name: 'list_models', arguments: { project_id: null } }),
  ).toMatchObject({ isError: true });
  const invalid: ToolArguments[] = [
    {},
    { project_id: null, cwd: '/' },
    { project_id: '@unassigned' },
    { project_id: 'missing' },
    { project_id: '' },
  ];
  for (const args of invalid)
    expect(await call('list_models', args)).toMatchObject({ isError: true });
  expect(read).not.toHaveBeenCalled();
  expect((await call('list_models', { project_id: null })).structuredContent).toMatchObject({
    project_id: null,
    scope: 'global',
    provisional: true,
    models: [],
  });
  expect(read).toHaveBeenCalledWith(undefined, { modelsOnly: true });
  expect(existsSync(root)).toBe(false);
  mkdirSync(root);
  expect((await call('list_models', { project_id: null })).structuredContent).toMatchObject({
    scope: 'unassigned_root',
    provisional: true,
  });
  expect(read).toHaveBeenLastCalledWith(realpathSync(root), { modelsOnly: true });
});

it('fails closed on stale provider metadata, backend errors and unverified runtimes', async () => {
  const { codex, call, managed } = await setupManaged();
  const args = { project_id: 'project' };
  const query = () => call('list_models', args);
  expect(await managed.callTool({ name: 'list_models', arguments: args })).toMatchObject({
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  const read = vi
    .spyOn(codex, 'readRuntimeSettings')
    .mockRejectedValueOnce(new Error('private https://endpoint.example/key'))
    .mockResolvedValueOnce({
      ...snapshot('one'),
      modelCatalog: { provider: 'another', models: [] },
    })
    .mockResolvedValueOnce({
      ...snapshot('one'),
      modelCatalog: { provider: 'one', models: [], unavailable: true },
    });
  for (let i = 0; i < 3; i++) {
    const response = await query();
    expect(response).toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'MODEL_CATALOG_UNAVAILABLE' } },
    });
    expect(JSON.stringify(response)).not.toMatch(/private|endpoint/);
  }
  codex.compatibility = 'unverified';
  expect(await query()).toMatchObject({
    structuredContent: { error: { code: 'MODEL_CATALOG_UNSUPPORTED' } },
  });
  codex.compatibility = 'unavailable';
  expect(await query()).toMatchObject({
    structuredContent: { error: { code: 'CODEX_UNAVAILABLE' } },
  });
  expect(read).toHaveBeenCalledTimes(3);
});

it.each(['caller', 'project'])('rechecks %s access after awaiting the provider', async (revoke) => {
  const { codex, call, session, observe, projects } = await setupManaged();
  const gate = deferred<RuntimeSettings>();
  const read = vi.spyOn(codex, 'readRuntimeSettings').mockReturnValue(gate.promise);
  const id = operationId();
  const args = { project_id: 'project' };
  const response = call('list_models', args, session, id);
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  if (revoke === 'project') projects.remove('project');
  else observe(session, id, 'list_models', args, { started: false });
  gate.resolve(snapshot('private'));
  const result = await response;
  expect(result).toMatchObject({
    isError: true,
    structuredContent: {
      error: { code: revoke === 'project' ? 'PROJECT_NOT_FOUND' : 'MCP_SESSION_REQUIRED' },
    },
  });
  expect(JSON.stringify(result)).not.toContain('private');
});
