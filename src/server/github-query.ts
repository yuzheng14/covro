import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import type { GithubQueryFailure, GithubQueryMethod } from '../shared/github-query.js';
import { validVersion } from '../shared/versions.js';

const exec = promisify(execFile);
const repository = 'repos/yuzheng14/covro';
const accept = 'application/vnd.github+json';
const timeout = 10_000;
const maxBody = 1024 * 1024;

type Query = { type: 'repository' } | { type: 'release'; version: string };
type Result =
  | { state: 'ok'; body: unknown }
  | { state: 'missing' }
  | { state: 'error'; reason: GithubQueryFailure };
type HttpResult = { status: number; headers: Headers; body: string };

function ghEnvironment() {
  const home = homedir();
  // Keep this service's tool shims and credential environment. Do not start a login shell.
  const fallback =
    process.platform === 'win32'
      ? []
      : [
          join(home, '.local/bin'),
          ...(process.platform === 'darwin'
            ? ['/opt/homebrew/bin']
            : ['/home/linuxbrew/.linuxbrew/bin']),
          '/usr/local/bin',
          '/usr/bin',
          '/bin',
        ];
  const directories = [
    ...new Set([...(process.env.PATH ?? '').split(delimiter).filter(isAbsolute), ...fallback]),
  ];
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: directories.join(delimiter),
    GH_PROMPT_DISABLED: '1',
    GH_NO_UPDATE_NOTIFIER: '1',
    GH_TELEMETRY: 'false',
    NO_COLOR: '1',
  };
  for (const key of ['GH_DEBUG', 'DEBUG', 'GH_FORCE_TTY', 'CLICOLOR_FORCE']) delete env[key];
  return { directories, env, home };
}

async function ghRequest(endpoint: string): Promise<HttpResult | Result> {
  const { directories, env, home } = ghEnvironment();
  const program = process.platform === 'win32' ? 'gh.exe' : 'gh';
  let command: string | undefined;
  for (const directory of directories) {
    const path = join(directory, program);
    try {
      if (!(await stat(path)).isFile()) continue;
      await access(path, constants.X_OK);
      command = path;
      break;
    } catch {
      // A service may inherit PATH entries belonging to an unavailable version manager.
    }
  }
  if (!command) return { state: 'error', reason: 'cliUnavailable' };
  let output: string;
  try {
    ({ stdout: output } = await exec(
      command,
      [
        'api',
        '--hostname',
        'github.com',
        '--method',
        'GET',
        '--include',
        '--header',
        `Accept: ${accept}`,
        '--',
        endpoint,
      ],
      { env, cwd: home, timeout, maxBuffer: maxBody + 32 * 1024, windowsHide: true },
    ));
  } catch (error) {
    const failure = error as { code?: string | number; stdout?: string; stderr?: string };
    // CLI output and errors can contain sensitive details. Only return known classifications.
    if (
      typeof failure.code === 'string' &&
      ['ENOENT', 'EACCES', 'ENOEXEC', 'EPERM'].includes(failure.code)
    )
      return { state: 'error', reason: 'cliUnavailable' };
    if (
      failure.code === 4 ||
      (!failure.stdout && /to get started with github cli/i.test(failure.stderr ?? ''))
    )
      return { state: 'error', reason: 'cliNotLoggedIn' };
    if (failure.code !== 1) return { state: 'error', reason: 'unavailable' };
    output = failure.stdout ?? '';
  }
  // gh --include emits HTTP status and headers even when gh exits nonzero on HTTP errors.
  const separator = /\r?\n\r?\n/.exec(output);
  const status = /^HTTP\/\S+ (\d{3})(?: |\r?\n)/.exec(output);
  if (!separator || !status) return { state: 'error', reason: 'unavailable' };
  const headers = new Headers();
  for (const line of output.slice(0, separator.index).split(/\r?\n/).slice(1)) {
    const colon = line.indexOf(':');
    if (colon > 0) headers.append(line.slice(0, colon), line.slice(colon + 1).trim());
  }
  return {
    status: Number(status[1]),
    headers,
    body: output.slice(separator.index + separator[0].length),
  };
}

async function directRequest(endpoint: string): Promise<HttpResult> {
  const response = await fetch(`https://api.github.com/${endpoint}`, {
    headers: { accept },
    signal: AbortSignal.timeout(timeout),
    redirect: 'error',
  });
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBody) {
        await reader.cancel();
        throw new Error('GitHub response too large');
      }
      chunks.push(value);
    }
  }
  return {
    status: response.status,
    headers: response.headers,
    body: Buffer.concat(chunks).toString('utf8'),
  };
}

function rateLimitUntil({ status, headers, body }: HttpResult, now: number) {
  if (status !== 403 && status !== 429) return undefined;
  const exhausted = headers.get('x-ratelimit-remaining') === '0';
  const retry = headers.get('retry-after');
  if (status !== 429 && !exhausted && !retry && !/rate limit/i.test(body)) return undefined;
  const retryAfter =
    retry && /^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry ?? '');
  const reset = exhausted ? Number(headers.get('x-ratelimit-reset')) * 1000 : NaN;
  const times = [retryAfter, reset].filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value) && value > now,
  );
  return times.length ? Math.max(...times) : now + 60_000;
}

/** Service-owned, read-only GitHub endpoints. Callers can only select a query and its typed inputs. */
export function createGithubQuery() {
  const rateLimitedUntil = new Map<GithubQueryMethod, number>();
  return async (method: GithubQueryMethod, query: Query): Promise<Result> => {
    let endpoint = repository;
    if (query.type === 'release') {
      if (
        query.version.length > 128 ||
        query.version.trim() !== query.version ||
        !validVersion(query.version)
      )
        return { state: 'error', reason: 'unavailable' };
      endpoint += `/releases/tags/${encodeURIComponent(`v${query.version}`)}`;
    }
    if ((rateLimitedUntil.get(method) ?? 0) > Date.now())
      return { state: 'error', reason: 'rateLimited' };
    try {
      const result = await (method === 'cli' ? ghRequest(endpoint) : directRequest(endpoint));
      if ('state' in result) return result;
      const until = rateLimitUntil(result, Date.now());
      if (until) {
        rateLimitedUntil.set(method, Math.max(until, rateLimitedUntil.get(method) ?? 0));
        return { state: 'error', reason: 'rateLimited' };
      }
      if (result.status === 404) return { state: 'missing' };
      if (method === 'cli' && result.status === 401)
        return { state: 'error', reason: 'cliAuthFailed' };
      if (method === 'cli' && result.status === 403)
        return { state: 'error', reason: 'cliAccessDenied' };
      if (result.status !== 200 || Buffer.byteLength(result.body) > maxBody)
        return { state: 'error', reason: 'unavailable' };
      return { state: 'ok', body: JSON.parse(result.body) };
    } catch {
      return { state: 'error', reason: 'unavailable' };
    }
  };
}
