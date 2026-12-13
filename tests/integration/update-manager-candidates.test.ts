import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import lockfile from 'proper-lockfile';
import { CODEX_COMPATIBILITY } from '../../src/codex/compatibility.js';
import { paths, packageInfo } from '../../src/cli/paths.js';
import { UpdateManager } from '../../src/updates/manager.js';
import * as registry from '../../src/updates/registry.js';
import * as runtime from '../../src/updates/runtime.js';
import * as codexTarget from '../../src/updates/codex-target.js';
import { nullLogger } from '../../src/logging/logger.js';
import { captureLogger } from '../fixtures/logging.js';
import { automaticCandidate, waitForAutomaticPlan } from '../../src/updates/plan.js';
import { deferred } from './domain-helpers.js';
const identity = {
  binary: 'codex',
  resolved: '/codex',
  executable: '/codex',
  file: 'test',
  version: CODEX_COMPATIBILITY.recommended,
  node: process.execPath,
  cwd: process.cwd(),
  environment: 'test',
};
import { runningRuntime } from '../../src/cli/runtime.js';
import { readJson, saveJson } from '../../src/updates/files.js';
import type { ReleaseChannel, UpdateRun, UpdateSettings } from '../../src/shared/updates.js';

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn: vi.fn(),
}));
vi.mock('node:fs/promises', async (original) => ({
  ...(await original<typeof import('node:fs/promises')>()),
  copyFile: vi.fn(),
}));

const commit = (version: string) => createHash('sha1').update(version).digest('hex');
const cleanup: (() => unknown)[] = [];
const originalVersion = packageInfo.version;
afterEach(async () => {
  for (const action of cleanup.splice(0).reverse()) await action();
  packageInfo.version = originalVersion;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function fixture(
  channel: ReleaseChannel,
  version = '0.2.0',
  automatic = false,
  publications?: ReturnType<typeof devHistory>,
) {
  const directory = await mkdtemp(join(tmpdir(), 'covro-candidates-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  vi.spyOn(registry, 'inspectInstallation').mockResolvedValue(undefined);
  vi.spyOn(codexTarget, 'probeRestartCodex').mockResolvedValue({
    identity: publications ? { ...identity, version: '0.177.1' } : identity,
    configuration: 'test',
    launch: 'test',
  });
  vi.spyOn(codexTarget, 'codexConfiguration').mockResolvedValue('test');
  vi.spyOn(runtime, 'resolveRuntimeTarget').mockResolvedValue({
    ...runningRuntime(),
    npm: '/npm/bin/npm-cli.js',
    npmVersion: '11.0.0',
    prefix: '/npm',
    globalRoot: '/npm/lib/node_modules',
    path: process.env.PATH!,
    version: packageInfo.version,
  });
  let tags: Record<string, string | number> = {
    latest: version,
    beta: '0.2.0-beta.1',
    dev: '0.1.1-dev.8',
  };
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const tag = String(url).split('/').at(-1)!;
    if (publications) {
      if (tag === 'dev') return Response.json(publications.versions[publications['dist-tags'].dev]);
      if (tag === encodeURIComponent(publications.name)) return Response.json(publications);
      return new Response('', { status: 404 });
    }
    const version = tags[tag] ?? 404;
    return typeof version === 'number'
      ? new Response('', { status: version })
      : new Response(
          JSON.stringify({
            name: '@covro/covro',
            version,
            covroCommit: commit(version),
            covroCodex: CODEX_COMPATIBILITY,
          }),
        );
  });
  vi.mocked(spawn).mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
    queueMicrotask(() => child.emit('spawn'));
    return child as unknown as ReturnType<typeof spawn>;
  });
  const location = {
    ...paths(join(directory, 'config.json')),
    home: directory,
    state: join(directory, 'state'),
  };
  const { logger, records } = captureLogger();
  const manager = new UpdateManager(
    location,
    directory,
    () => CODEX_COMPATIBILITY.recommended,
    logger,
    () => identity,
  );
  cleanup.push(() => manager.close());
  await saveJson(join(manager.context!.directory, 'settings.json'), { channel, automatic });
  await manager.initialize();
  await vi.waitFor(async () => expect((await manager.status()).checkedAt).toBeDefined());
  // Startup checks are asynchronous; let the automatic handler finish before later assertions.
  await vi.waitFor(async () =>
    expect((await manager.status()).run?.phase ?? 'idle').toBe(automatic ? 'waiting' : 'idle'),
  );
  if (automatic)
    await vi.waitFor(async () =>
      expect(await lockfile.check(manager.context!.directory)).toBe(false),
    );
  return {
    manager,
    records,
    fetch,
    location,
    directory,
    setTags: (next: typeof tags) => {
      tags = next;
    },
  };
}

it.each(['beta', 'dev'] as const)(
  '%s installs stable and preserves its subscription through activation and restart',
  async (channel) => {
    packageInfo.version = `0.2.0-${channel}.1`;
    const { manager, location, directory, setTags } = await fixture(channel);
    const checked = await manager.check();
    expect(checked).toMatchObject({
      settings: { channel },
      available: {
        version: '0.2.0',
        channel: 'stable',
        requestedChannel: channel,
        commit: commit('0.2.0'),
        downgrade: false,
      },
    });
    const id = crypto.randomUUID();
    const started = await manager.start({ clientOperationId: id });
    expect(started.run).toMatchObject({
      target: '0.2.0',
      channel,
      sourceChannel: 'stable',
      commit: commit('0.2.0'),
    });
    expect(spawn).toHaveBeenCalledOnce();
    await saveJson(join(manager.context!.directory, 'run.json'), {
      ...started.run,
      phase: 'verifying',
    });
    packageInfo.version = '0.2.0';
    manager.close();
    const restarted = new UpdateManager(
      location,
      directory,
      () => CODEX_COMPATIBILITY.recommended,
      nullLogger,
      () => identity,
    );
    cleanup.push(() => restarted.close());
    await restarted.initialize();
    await restarted.commitActivation(id);
    expect((await restarted.status()).settings.channel).toBe(channel);
    expect(
      await readJson<UpdateSettings>(join(restarted.context!.directory, 'settings.json')),
    ).toMatchObject({ channel });
    expect((await restarted.check()).available).toMatchObject({
      version: '0.2.0',
      downgrade: false,
    });
    expect((await restarted.start({ clientOperationId: crypto.randomUUID() })).run?.id).toBe(id);
    expect(spawn).toHaveBeenCalledOnce();
    setTags({ latest: '0.2.0', [channel]: `0.3.0-${channel}.1` });
    expect((await restarted.check()).available).toMatchObject({
      version: `0.3.0-${channel}.1`,
      channel,
      requestedChannel: channel,
    });
  },
);

it.each(['beta', 'dev'] as const)(
  '%s automatic startup uses the same stable selection and subscription',
  async (channel) => {
    packageInfo.version = `0.2.0-${channel}.1`;
    const { manager } = await fixture(channel, '0.2.0', true);
    expect((await manager.status()).run).toMatchObject({
      target: '0.2.0',
      channel,
      sourceChannel: 'stable',
    });
  },
);

it('uses the explicit requested subscription for a CLI or HTTP channel switch', async () => {
  packageInfo.version = '0.1.0';
  const { manager } = await fixture('stable');
  expect(
    (await manager.start({ clientOperationId: crypto.randomUUID(), channel: 'dev' })).run,
  ).toMatchObject({ channel: 'dev', sourceChannel: 'stable', target: '0.2.0' });
});

it('keeps the last saved automatic-update setting when writing settings fails', async () => {
  const { manager } = await fixture('stable');
  const filename = join(manager.context!.directory, 'settings.json');
  const backup = `${filename}.backup`;
  await rename(filename, backup);
  await mkdir(filename);

  const next = { channel: 'stable', automatic: true } as const;
  await expect(manager.configure(next)).rejects.toThrow();
  await expect(manager.status()).resolves.toMatchObject({
    settings: { channel: 'stable', automatic: false },
  });

  await rm(filename, { recursive: true });
  await rename(backup, filename);
  await expect(manager.configure(next)).resolves.toMatchObject({ settings: next });
  await expect(readJson(filename)).resolves.toEqual(next);
});

it.each(['beta', 'dev'] as const)(
  '%s never automatically downgrades or repeats an equal SemVer version',
  async (channel) => {
    vi.useFakeTimers();
    packageInfo.version = `0.3.0-${channel}.1`;
    const { manager, setTags } = await fixture(channel);
    await manager.configure({ channel, automatic: true });
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect((await manager.status()).available?.downgrade).toBe(true);
    expect(spawn).not.toHaveBeenCalled();
    await expect(manager.start({ clientOperationId: crypto.randomUUID() })).rejects.toMatchObject({
      code: 'UPDATE_DOWNGRADE',
    });
    setTags({ latest: packageInfo.version + '+same', [channel]: 404 });
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    await manager.start({ clientOperationId: crypto.randomUUID() });
    expect(spawn).not.toHaveBeenCalled();
    setTags({ latest: '0.2.0', [channel]: 404 });
    expect(
      (await manager.start({ clientOperationId: crypto.randomUUID(), allowDowngrade: true })).run,
    ).toMatchObject({ target: '0.2.0', channel, sourceChannel: 'stable' });
  },
);

it('clears a stale candidate and blocks installation after a partial registry failure', async () => {
  packageInfo.version = '0.1.0';
  const { manager, setTags } = await fixture('dev');
  expect((await manager.check()).available).toBeDefined();
  setTags({ latest: '0.2.0', dev: 503 });
  expect(await manager.check()).toMatchObject({
    available: undefined,
    checkError: expect.stringContaining('503'),
  });
  await expect(manager.start({ clientOperationId: crypto.randomUUID() })).rejects.toMatchObject({
    code: 'UPDATE_CHECK_FAILED',
  });
  expect(spawn).not.toHaveBeenCalled();
  expect(await readJson<UpdateRun>(join(manager.context!.directory, 'run.json'))).toBeUndefined();
});

it('migrates an equal version while retaining Codex activation checks and the durable update directory', async () => {
  packageInfo.version = '0.2.0';
  const { manager, location, directory } = await fixture('stable');
  const target = {
    ...(await runtime.resolveRuntimeTarget()),
    node: '/new/node',
    nodeVersion: '24.22.1',
    root: '/new/lib/node_modules/@covro/covro',
    entry: '/new/lib/node_modules/@covro/covro/bin/covro.mjs',
    covroCodex: CODEX_COMPATIBILITY,
  };
  vi.mocked(runtime.resolveRuntimeTarget).mockResolvedValue(target);
  const started = await manager.start({ clientOperationId: crypto.randomUUID() });
  expect(started.run).toMatchObject({ from: '0.2.0', target: '0.2.0', runtime: { target } });
  expect(spawn).toHaveBeenCalledOnce();
  expect(await readJson(join(location.state, 'updates.json'))).toEqual({
    directory: manager.context!.directory,
  });
  expect(await readJson(join(manager.context!.directory, 'context.json'))).toMatchObject({
    reuseTarget: true,
    target,
  });
  await saveJson(join(manager.context!.directory, 'run.json'), {
    ...started.run,
    phase: 'verifying',
  });
  // Matching Covro versions alone cannot authorize an old Node process to commit the new runtime.
  await expect(manager.commitActivation(started.run!.id)).rejects.toThrow('Node');
  const restarted = new UpdateManager(
    location,
    directory,
    () => CODEX_COMPATIBILITY.recommended,
    nullLogger,
    () => identity,
  );
  cleanup.push(() => restarted.close());
  await restarted.initialize();
  expect(restarted.context!.directory).toBe(manager.context!.directory);
});

it('selects a newer preinstalled target without silently downgrading it to the channel tag', async () => {
  packageInfo.version = '0.3.0';
  const { manager } = await fixture('stable', '0.2.0');
  const target = {
    ...(await runtime.resolveRuntimeTarget()),
    node: '/new/node',
    version: '0.4.0',
    covroCodex: CODEX_COMPATIBILITY,
  };
  vi.mocked(runtime.resolveRuntimeTarget).mockResolvedValue(target);
  expect((await manager.check()).available).toMatchObject({ version: '0.4.0', downgrade: false });
  expect((await manager.start({ clientOperationId: crypto.randomUUID() })).run?.target).toBe(
    '0.4.0',
  );
});

it('merges automatic targets into one plan and freezes exact metadata only after a fresh idle check', async () => {
  packageInfo.version = '0.1.0';
  const { manager, setTags } = await fixture('dev', '0.2.0', true);
  const original = (await manager.status()).run!;
  expect(original).toMatchObject({ phase: 'waiting', automatic: { revision: 'initial' } });
  for (const version of ['0.3.0-dev.3', '0.3.0-dev.4']) {
    setTags({ latest: '0.2.0', dev: version });
    const checked = await manager.automaticPlan(original.id, true);
    await saveJson(join(manager.context!.directory, 'run.json'), {
      ...original,
      ...automaticCandidate(checked, original),
    });
    expect(
      await manager.freezeAutomatic(original.id, checked.checkedAt!, () => ({ ready: false })),
    ).toEqual({ ready: false });
  }
  const checked = await manager.automaticPlan(original.id, true);
  const frozen = await manager.freezeAutomatic(original.id, checked.checkedAt!, () => ({
    ready: true,
  }));
  expect(frozen.run).toMatchObject({
    id: original.id,
    target: '0.3.0-dev.4',
    codex: { target: { identity } },
    commit: commit('0.3.0-dev.4'),
    phase: 'installing',
    transactionStartedAt: expect.any(Number),
  });
  expect(spawn).toHaveBeenCalledOnce();
  await expect(manager.cancel(original.id)).rejects.toMatchObject({ code: 'UPDATE_PLAN_FIXED' });
  await expect(manager.configure({ channel: 'stable', automatic: false })).rejects.toMatchObject({
    code: 'UPDATE_PLAN_FIXED',
  });
  setTags({ latest: '0.4.0', dev: '0.5.0-dev.1' });
  await expect(manager.check()).rejects.toMatchObject({ code: 'UPDATE_PLAN_FIXED' });
  expect((await manager.status()).run?.target).toBe('0.3.0-dev.4');
});

it.each(['disable', 'channel', 'cancel', 'off-on'] as const)(
  'invalidates waiting plans and in-flight queries on %s',
  async (change) => {
    packageInfo.version = '0.1.0';
    const { manager, fetch, setTags } = await fixture('dev', '0.2.0', true);
    const run = (await manager.status()).run!;
    let release!: () => void;
    const pending = new Promise<void>((done) => {
      release = done;
    });
    const original = fetch.getMockImplementation()!;
    setTags({ latest: '0.2.0', dev: '0.3.0-dev.2' });
    fetch.mockClear();
    fetch.mockImplementation(async (...args) => {
      await pending;
      return original(...args);
    });
    const probe = expect(manager.automaticPlan(run.id, true)).rejects.toMatchObject({
      code: 'UPDATE_PLAN_CANCELLED',
    });
    const manual = manager.check();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    if (change === 'cancel') await manager.cancel(run.id);
    else {
      await manager.configure({
        channel: change === 'channel' ? 'stable' : 'dev',
        automatic: change === 'channel',
      });
      if (change === 'off-on') await manager.configure({ channel: 'dev', automatic: true });
    }
    release();
    await probe;
    expect((await manual).available?.version).not.toBe('0.3.0-dev.2');
    expect((await manager.status()).run?.id).toBe(run.id);
    await expect(
      manager.freezeAutomatic(run.id, Date.now(), () => ({ ready: true })),
    ).rejects.toMatchObject({ code: 'UPDATE_PLAN_CANCELLED' });
    expect(spawn).toHaveBeenCalledOnce();
  },
);

it('never marks a manually selected candidate as a moving automatic plan', async () => {
  packageInfo.version = '0.1.0';
  const { manager, setTags } = await fixture('dev');
  const started = await manager.start({ clientOperationId: crypto.randomUUID() });
  expect(started.run?.automatic).toBeUndefined();
  setTags({ latest: '0.3.0', dev: '0.4.0-dev.1' });
  await expect(manager.check()).rejects.toMatchObject({ code: 'UPDATE_PLAN_FIXED' });
  expect((await manager.status()).run?.target).toBe('0.2.0');
});

it('publishes complete check snapshots while another runtime probe is pending', async () => {
  packageInfo.version = '0.1.0';
  const { manager, setTags } = await fixture('dev');
  const before = await manager.status();
  const target = await runtime.resolveRuntimeTarget();
  let release!: () => void;
  const pending = new Promise<void>((done) => {
    release = done;
  });
  vi.mocked(runtime.resolveRuntimeTarget).mockImplementationOnce(async () => {
    await pending;
    return target;
  });
  setTags({ latest: '0.3.0', dev: '0.4.0-dev.1' });
  const check = manager.check();
  await Promise.resolve();
  expect(await manager.status()).toMatchObject({
    available: before.available,
    runtime: before.runtime,
  });
  release();
  expect((await check).available?.version).toBe('0.4.0-dev.1');
});

it('reports a channel probe failure even with a preinstalled fallback, so automatic plans cannot use incomplete channel results', async () => {
  packageInfo.version = '0.1.0';
  const { manager, setTags } = await fixture('dev');
  vi.mocked(runtime.resolveRuntimeTarget).mockResolvedValue({
    ...(await runtime.resolveRuntimeTarget()),
    node: '/new/node',
    version: '0.4.0',
    covroCommit: 'local-commit',
    covroCodex: CODEX_COMPATIBILITY,
  });
  setTags({ latest: '0.2.0', dev: 503 });
  expect(await manager.check()).toMatchObject({
    available: { version: '0.4.0' },
    checkError: expect.stringContaining('503'),
  });
});

it('coalesces manual requests for the subscription and offers a newer candidate to the same plan', async () => {
  packageInfo.version = '0.1.0';
  const { manager, fetch, setTags } = await fixture('dev', '0.2.0', true);
  const run = (await manager.status()).run!;
  setTags({ latest: '0.2.0', dev: '0.3.0-dev.2' });
  const gate = deferred<void>();
  const lookup = fetch.getMockImplementation()!;
  fetch.mockClear();
  fetch.mockImplementationOnce(async (...args) => {
    await gate.promise;
    return lookup(...args);
  });
  const first = manager.check('stable');
  const second = manager.check();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect((await manager.automaticPlan(run.id)).available?.version).toBe('0.2.0');
  gate.resolve();
  for (const result of await Promise.all([first, second]))
    expect(result).toMatchObject({
      available: { version: '0.3.0-dev.2', requestedChannel: 'dev' },
      run: { id: run.id, target: '0.2.0', phase: 'waiting' },
    });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect((await manager.automaticPlan(run.id)).available?.version).toBe('0.3.0-dev.2');
  expect(spawn).toHaveBeenCalledOnce();
});

it('keeps the waiting plan on no update or a failed manual lookup and still rechecks before install', async () => {
  packageInfo.version = '0.1.0';
  const { manager, setTags } = await fixture('dev', '0.2.0', true);
  const run = (await manager.status()).run!;
  setTags({ latest: '0.1.0', dev: 404 });
  expect(await manager.check()).toMatchObject({
    available: { version: '0.1.0' },
    run,
  });
  setTags({ latest: '0.1.0', dev: 503 });
  expect(await manager.check()).toMatchObject({
    available: undefined,
    checkError: expect.stringContaining('503'),
    run,
  });
  expect((await manager.automaticPlan(run.id)).available?.version).toBe('0.2.0');
  expect((await manager.automaticPlan(run.id, true)).checkError).toContain('503');
  setTags({ latest: '0.2.0', dev: '0.3.0-dev.2' });
  expect(await manager.check()).toMatchObject({
    available: { version: '0.3.0-dev.2', codex: { status: 'verified' } },
    checkError: undefined,
    run,
  });
  expect((await manager.automaticPlan(run.id)).available?.version).toBe('0.3.0-dev.2');
  expect(spawn).toHaveBeenCalledOnce();
});

it('freezes the fresh candidate while a manual lookup is in flight and discards the late result', async () => {
  packageInfo.version = '0.1.0';
  const { manager, fetch, setTags } = await fixture('dev', '0.2.0', true);
  const run = (await manager.status()).run!;
  const gate = deferred<void>();
  const started = deferred<void>();
  const lookup = fetch.getMockImplementation()!;
  setTags({ latest: '0.2.0', dev: '0.5.0-dev.2' });
  fetch.mockImplementationOnce(async (...args) => {
    const response = await lookup(...args);
    started.resolve();
    await gate.promise;
    return response;
  });
  const manual = manager.check();
  await started.promise;
  setTags({ latest: '0.2.0', dev: '0.4.0-dev.1' });
  const fresh = await manager.automaticPlan(run.id, true);
  await saveJson(join(manager.context!.directory, 'run.json'), {
    ...run,
    ...automaticCandidate(fresh, run),
  });
  const frozen = await manager.freezeAutomatic(run.id, fresh.checkedAt!, () => ({ ready: true }));
  expect(frozen.run).toMatchObject({
    phase: 'installing',
    target: '0.4.0-dev.1',
    commit: commit('0.4.0-dev.1'),
  });
  await expect(manager.check()).rejects.toMatchObject({ code: 'UPDATE_PLAN_FIXED' });
  gate.resolve();
  expect((await manual).run).toEqual(frozen.run);
  expect((await manager.status()).available?.version).not.toBe('0.5.0-dev.2');
  expect(spawn).toHaveBeenCalledOnce();
});

const dev = (n: number) => `0.20.1-dev.${n}`;
function devHistory(head = 3) {
  return {
    name: '@covro/covro',
    'dist-tags': { dev: dev(head) },
    versions: Object.fromEntries(
      [2, 3].map((n) => {
        const version = dev(n);
        const cli = n === 2 ? '0.177.1' : '0.177.3';
        return [
          version,
          {
            name: '@covro/covro',
            version,
            covroChannel: 'dev',
            covroCommit: commit(version),
            covroCodex: { recommended: cli, verified: [cli], unsupported: [] },
          },
        ];
      }),
    ),
  };
}

it.each([2, 3])(
  'keeps the verified dev.2 plan at startup with dev.%i and after an unverified release appears while busy',
  async (head) => {
    packageInfo.version = dev(1);
    const publications = devHistory(head);
    const { manager, records } = await fixture('dev', dev(head), true, publications);
    const run = (await manager.status()).run!;
    expect(run).toMatchObject({
      target: dev(2),
      codex: { version: '0.177.1' },
      commit: commit(dev(2)),
    });
    let busy = true;
    const frozen = await waitForAutomaticPlan(run, {
      status: (fresh) => manager.automaticPlan(run.id, fresh),
      readiness: async () => ({ ready: !busy }),
      save: (next) => saveJson(join(manager.context!.directory, 'run.json'), next),
      freeze: (checkedAt) => manager.freezeAutomatic(run.id, checkedAt, () => ({ ready: true })),
      pause: async () => {
        busy = false;
        publications['dist-tags'].dev = dev(3);
        const checked = await manager.check('beta');
        expect(checked).toMatchObject({
          available: {
            version: dev(3),
            codex: { status: 'unverified', manifest: { recommended: '0.177.3' } },
          },
          automaticTarget: {
            version: dev(2),
            codex: { status: 'verified', manifest: { recommended: '0.177.1' } },
          },
        });
        expect(checked.available?.codex.reason).not.toContain('自动升级已暂停');
      },
    });
    expect(frozen).toMatchObject({
      id: run.id,
      target: dev(2),
      commit: commit(dev(2)),
      sourceChannel: 'dev',
      phase: 'installing',
      codex: { version: '0.177.1', confirmedUnverified: false },
    });
    expect(records).toContainEqual(
      expect.objectContaining({ event: 'update.started', updateId: run.id, version: dev(2) }),
    );
    expect(records).toContainEqual(
      expect.objectContaining({
        event: 'update.plan_frozen',
        operationId: run.id,
        version: dev(2),
        codexVersion: '0.177.1',
        outcome: 'succeeded',
      }),
    );
    expect(spawn).toHaveBeenCalledOnce();
  },
);

it('rejects a changed commit before updating the durable plan and a replaced Codex after the fresh check', async () => {
  packageInfo.version = dev(1);
  const publications = devHistory();
  const { manager } = await fixture('dev', dev(3), true, publications);
  const run = (await manager.status()).run!;
  const initial = await manager.automaticPlan(run.id);
  expect(
    await manager.freezeAutomatic(run.id, initial.checkedAt!, () => ({ ready: true })),
  ).toEqual({ ready: false });
  publications.versions[dev(2)]!.covroCommit = 'b'.repeat(40);
  const changed = await manager.automaticPlan(run.id, true);
  expect(() => automaticCandidate(changed, run)).toThrow('来源');
  publications.versions[dev(2)]!.covroCommit = commit(dev(2));
  const fresh = await manager.automaticPlan(run.id, true);
  vi.mocked(codexTarget.probeRestartCodex).mockResolvedValueOnce({
    ...fresh.automaticTarget!.codexTarget!,
    identity: { ...fresh.automaticTarget!.codexTarget!.identity, file: 'replaced' },
  });
  await expect(
    manager.freezeAutomatic(run.id, fresh.checkedAt!, () => ({ ready: true })),
  ).rejects.toThrow('Codex');
  expect((await manager.status()).run?.transactionStartedAt).toBeUndefined();
});

it('suppresses unchanged failures, then rechecks a paused target against the new restart CLI', async () => {
  packageInfo.version = dev(1);
  const { manager } = await fixture('dev', dev(3), true, devHistory());
  const run = (await manager.status()).run!;
  const receipt = join(manager.context!.directory, 'run.json');
  await saveJson(receipt, { ...run, phase: 'failed' });
  await manager['automatic']();
  expect(spawn).toHaveBeenCalledOnce();
  // Older versions recorded the unverified channel head as a failed waiting plan.
  const latest = (await manager.status()).available!;
  await saveJson(receipt, {
    ...run,
    phase: 'failed',
    target: dev(3),
    candidate: latest,
    commit: latest.commit,
    codex: { ...run.codex, manifest: latest.codex.manifest },
  });
  vi.mocked(codexTarget.probeRestartCodex).mockResolvedValue({
    ...latest.codexTarget!,
    identity: { ...identity, version: '0.177.3' },
  });
  await manager['automatic']();
  expect(spawn).toHaveBeenCalledTimes(2);
  const next = (await manager.status()).run!;
  expect(next).toMatchObject({ target: dev(3), codex: { version: '0.177.3' }, phase: 'waiting' });
  await saveJson(receipt, { ...next, phase: 'rolledBack' });
  await manager['automatic']();
  expect(spawn).toHaveBeenCalledTimes(2);
});

it('keeps manual confirmation tied to the channel head when automatic history fails and logs no registry data', async () => {
  packageInfo.version = dev(1);
  const { manager, fetch, records } = await fixture('dev', dev(3), false, devHistory());
  await manager.configure({ channel: 'dev', automatic: true });
  const lookup = fetch.getMockImplementation()!;
  fetch.mockImplementation(async (url, options) => {
    if (String(url) === registry.packageMetadataUrl()) throw new Error('private-history-body');
    return lookup(url, options);
  });
  await manager['automatic']();
  const checked = await manager.status();
  expect(checked.available?.version).toBe(dev(3));
  expect(checked.automaticTarget).toBeUndefined();
  expect(checked.automaticError).toBeDefined();
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'update.automatic_check_failed',
      durationMs: expect.any(Number),
    }),
  );
  expect(JSON.stringify([records, checked])).not.toContain('private-history-body');
  expect(spawn).not.toHaveBeenCalled();
  const start = (n: number) =>
    manager.start({
      clientOperationId: crypto.randomUUID(),
      codexConfirmation: { target: dev(n), version: '0.177.1' },
    });
  await expect(start(2)).rejects.toMatchObject({ code: 'UPDATE_CODEX_CHANGED' });
  const manual = await start(3);
  expect(manual.run).toMatchObject({ target: dev(3), codex: { confirmedUnverified: true } });
  expect(manual.run?.automatic).toBeUndefined();
});
