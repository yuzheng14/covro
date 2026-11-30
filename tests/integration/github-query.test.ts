import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createGithubQuery } from '../../src/server/github-query.js';
import { releaseNotesUrl } from '../../src/shared/release-notes.js';
import { createGithubQuerySettings } from '../../src/updates/github-query-settings.js';

const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function temporaryDirectory() {
  const directory = await mkdtemp(join(tmpdir(), 'covro-github-query-'));
  directories.push(directory);
  return directory;
}

const version = '0.4.0+build.1';
const release = (body: string) => ({
  tag_name: `v${version}`,
  html_url: releaseNotesUrl(version),
  draft: false,
  body,
});

it('selects and persists the method independently, dropping stale caches after switching away and back', async () => {
  const directory = await temporaryDirectory();
  const query = vi.fn<ReturnType<typeof createGithubQuery>>();
  let finishDirect!: (result: Awaited<ReturnType<typeof query>>) => void;
  query.mockReturnValueOnce(new Promise((resolve) => (finishDirect = resolve)));
  query.mockResolvedValueOnce({ state: 'ok', body: release('CLI notes') });
  query.mockResolvedValueOnce({ state: 'ok', body: release('New direct notes') });
  const settings = createGithubQuerySettings(directory, query);
  expect(await settings.settings()).toEqual({ method: 'direct' });
  const previous = settings.releaseNotes(version, false);
  await vi.waitFor(() => expect(query).toHaveBeenCalledTimes(1));
  await expect(settings.configure({ method: 'cli', endpoint: 'arbitrary' })).rejects.toThrow();
  expect(await settings.configure({ method: 'cli' })).toEqual({ method: 'cli' });
  expect(await settings.releaseNotes(version, false)).toMatchObject({
    method: 'cli',
    body: 'CLI notes',
  });
  expect(await createGithubQuerySettings(directory).settings()).toEqual({ method: 'cli' });
  await settings.configure({ method: 'direct' });
  expect(await settings.releaseNotes(version, false)).toMatchObject({
    method: 'direct',
    body: 'New direct notes',
  });
  finishDirect({ state: 'ok', body: release('Old direct notes') });
  expect(await previous).toMatchObject({ body: 'Old direct notes' });
  expect(await settings.releaseNotes(version, false)).toMatchObject({ body: 'New direct notes' });
  expect(query.mock.calls).toEqual(
    ['direct', 'cli', 'direct'].map((method) => [method, { type: 'release', version }]),
  );
});

const ghFixture = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.COVRO_QUERY_TRACE, JSON.stringify({
  args,
  noninteractive: process.env.GH_PROMPT_DISABLED,
  debug: process.env.GH_DEBUG || process.env.DEBUG,
  noUpdate: process.env.GH_NO_UPDATE_NOTIFIER,
}) + '\\n');
const response = JSON.parse(process.env.COVRO_QUERY_RESPONSE);
if (response.http) {
  process.stdout.write('HTTP/2.0 ' + response.http + ' status\\r\\n' + Object.entries(response.headers || {})
    .map(([key, value]) => key + ': ' + value + '\\r\\n').join('') + '\\r\\n' + JSON.stringify(response.body || {}));
}
process.stderr.write('private error details ghp_not_a_real_token');
process.exitCode = response.exit || 0;
`;

it.skipIf(process.platform === 'win32')(
  'runs a service-PATH gh shim with fixed read-only arguments and classifies its real process responses',
  async () => {
    const dir = await temporaryDirectory();
    const program = join(dir, 'gh');
    await writeFile(program, ghFixture, { mode: 0o700 });
    const trace = join(dir, 'trace');
    vi.stubEnv('PATH', [dir, dirname(process.execPath), process.env.PATH].join(delimiter));
    vi.stubEnv('COVRO_QUERY_TRACE', trace);
    vi.stubEnv('GH_DEBUG', 'api');
    vi.stubEnv('DEBUG', 'true');
    const request = createGithubQuery();
    const notes = () => request('cli', { type: 'release', version });
    const respond = (value: object) => vi.stubEnv('COVRO_QUERY_RESPONSE', JSON.stringify(value));
    respond({ http: 200, body: release('CLI notes') });
    expect(await notes()).toEqual({ state: 'ok', body: release('CLI notes') });
    const [entry] = (await readFile(trace, 'utf8')).split('\n');
    expect(JSON.parse(entry!)).toEqual({
      args: [
        'api',
        '--hostname',
        'github.com',
        '--method',
        'GET',
        '--include',
        '--header',
        'Accept: application/vnd.github+json',
        '--',
        'repos/yuzheng14/covro/releases/tags/v0.4.0%2Bbuild.1',
      ],
      noninteractive: '1',
      noUpdate: '1',
    });
    expect(await request('cli', { type: 'release', version: '../../user' })).toEqual({
      state: 'error',
      reason: 'unavailable',
    });
    for (const [response, expected] of [
      [{ exit: 4 }, { state: 'error', reason: 'cliNotLoggedIn' }],
      [
        { exit: 1, http: 401 },
        { state: 'error', reason: 'cliAuthFailed' },
      ],
      [{ exit: 1, http: 404 }, { state: 'missing' }],
      [
        { exit: 1, http: 403 },
        { state: 'error', reason: 'cliAccessDenied' },
      ],
      [{ exit: 1 }, { state: 'error', reason: 'unavailable' }],
      [
        { exit: 1, http: 403, headers: { 'Retry-After': '60' } },
        { state: 'error', reason: 'rateLimited' },
      ],
    ] as const) {
      respond(response);
      expect(await notes()).toEqual(expected);
    }
    // An authenticated limit suppresses retry for other tags, without consuming the direct budget.
    const before = await readFile(trace, 'utf8');
    expect(await request('cli', { type: 'release', version: '0.4.1' })).toEqual({
      state: 'error',
      reason: 'rateLimited',
    });
    expect(await readFile(trace, 'utf8')).toBe(before);
    const fetcher = vi.fn(async () => Response.json(release('Direct notes')));
    vi.stubGlobal('fetch', fetcher);
    expect(await request('direct', { type: 'release', version })).toMatchObject({ state: 'ok' });

    await writeFile(program, '#!/nonexistent-covro-test-shell\n');
    await chmod(program, 0o700);
    expect(await createGithubQuery()('cli', { type: 'repository' })).toEqual({
      state: 'error',
      reason: 'cliUnavailable',
    });
  },
);

it('respects the direct primary limit until the advertised reset', async () => {
  vi.useFakeTimers();
  const now = new Date('2025-01-01T00:00:00Z');
  vi.setSystemTime(now);
  const fetcher = vi.fn(async () => Response.json(release('Direct notes')));
  fetcher.mockResolvedValueOnce(
    Response.json(
      {},
      {
        status: 403,
        headers: {
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(now.getTime() / 1000 + 180),
        },
      },
    ),
  );
  vi.stubGlobal('fetch', fetcher);
  const request = createGithubQuery();
  const notes = () => request('direct', { type: 'release', version });
  expect(await notes()).toEqual({ state: 'error', reason: 'rateLimited' });
  vi.advanceTimersByTime(120_000);
  expect(await notes()).toEqual({ state: 'error', reason: 'rateLimited' });
  expect(fetcher).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
  expect(await notes()).toMatchObject({ state: 'ok' });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
