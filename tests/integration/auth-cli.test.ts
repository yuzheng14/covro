import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { authCommand } from '../../src/cli/auth.js';
import { getHelp } from '../../src/cli/help.js';
import { parseArguments } from '../../src/cli/main.js';
import { readPassword } from '../../src/cli/password.js';
import { paths } from '../../src/cli/paths.js';
import * as logging from '../../src/logging/logger.js';
import { LoginStore } from '../../src/server/login/store.js';
import { captureLogger } from '../fixtures/logging.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function instance() {
  const root = await mkdtemp(join(tmpdir(), 'covro-auth-cli-'));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  vi.stubEnv('COVRO_HOME', root);
  return paths();
}

function terminal() {
  const input = Object.assign(new PassThrough(), {
    isTTY: true,
    isRaw: false,
    setRawMode(mode: boolean) {
      this.isRaw = mode;
    },
  });
  const output = Object.assign(new PassThrough(), { isTTY: true });
  let text = '';
  output.on('data', (chunk) => (text += chunk));
  return { input, output, text: () => text };
}

it('advertises both host-only commands and preserves explicit config selection', () => {
  expect(getHelp(['--help'])).toContain('auth');
  expect(getHelp(['auth', '-h'])).toContain('<init|reset>');
  expect(getHelp(['auth', 'init', '-h'])).toContain('auth.mode');
  expect(getHelp(['auth', 'reset', '--help'])).toContain('passkeys');
  for (const action of ['init', 'reset']) {
    const help = getHelp(['auth', action, '--help'])!;
    expect(help.split('\n').every((line) => line.length <= 78)).toBe(true);
    expect(parseArguments(['auth', action]).explicitConfig).toBe(false);
    expect(parseArguments(['--config', '/instance/config.json', 'auth', action])).toMatchObject({
      command: 'auth',
      subcommand: action,
      explicitConfig: true,
      location: { config: '/instance/config.json' },
    });
  }
});

it('rejects extra arguments without reflecting possible secrets, including on help paths', () => {
  for (const args of [
    ['auth'],
    ['auth', 'SECRET'],
    ['auth', 'init', 'SECRET'],
    ['auth', 'reset', '--password', 'SECRET'],
    ['auth', 'init', '--password=SECRET'],
    ['--password=SECRET', 'auth', 'reset'],
    ['auth', 'init', '--confirm', 'SECRET'],
  ]) {
    expect(() => parseArguments(args)).toThrow(/^(?!.*SECRET).+$/);
    if (args.some((arg) => arg.includes('SECRET')) && !args.includes('--confirm'))
      expect(() => getHelp([...args, '-h'])).toThrow(/^(?!.*SECRET).+$/);
  }
});

it('masks editing and split UTF-8, preserving Unicode and surrounding spaces', async () => {
  const { input, output, text } = terminal();
  const result = readPassword(input, (line) => output.write(line));
  expect(input.isRaw).toBe(true);
  const password = '  密码🙂 test sentence  ';
  const paste = Buffer.from(`${password}x\x7f\r\n${password}\r`);
  input.write(paste.subarray(0, 3));
  input.write(paste.subarray(3));
  await expect(result).resolves.toBe(password);
  expect(input.isRaw).toBe(false);
  expect(input.listenerCount('keypress')).toBe(0);
  expect(text()).toContain('*'.repeat(Array.from(password).length));
  expect(text()).not.toMatch(/🙂|test|sentence|x/);
});

it('rejects mismatches, interrupts and incomplete confirmation, restoring the terminal', async () => {
  for (const value of ['secret\rdifferent\r', 'secret\x03', 'secret\r\x04', 'secret\rsecret']) {
    const { input, output, text } = terminal();
    const result = readPassword(input, (line) => output.write(line));
    input.end(value);
    await expect(result).rejects.toThrow(/不一致|取消/);
    expect(input.isRaw).toBe(false);
    expect(input.listenerCount('keypress')).toBe(0);
    expect(text()).not.toContain('secret');
  }
});

it('fails closed when echo cannot be disabled or the terminal disconnects', async () => {
  const broken = terminal();
  broken.input.setRawMode = () => {};
  await expect(readPassword(broken.input, (t) => broken.output.write(t))).rejects.toThrow(
    '无法隐藏',
  );
  expect(broken.text().trim()).toBe('');

  const { input, output } = terminal();
  const result = readPassword(input, (line) => output.write(line));
  input.destroy();
  await expect(result).rejects.toThrow('取消');
  expect(input.isRaw).toBe(false);
});

it('refuses pipes and environment credentials before touching an instance', async () => {
  const location = await instance();
  vi.stubEnv('COVRO_PASSWORD', 'SECRET_ENVIRONMENT_PASSWORD');
  for (const side of ['input', 'output'] as const) {
    const tty = terminal();
    tty[side].isTTY = false;
    tty.input.end('SECRET_PIPE\n');
    await expect(
      authCommand(location, { reset: false, explicitConfig: false }, tty.input, tty.output),
    ).rejects.toThrow('交互式终端');
    expect(tty.text()).toBe('');
  }
  expect(await readdir(location.home)).toEqual([]);
});

it('only creates a missing default config for init and keeps local mode', async () => {
  const location = await instance();
  for (const [reset, explicitConfig] of [
    [true, false],
    [false, true],
  ] as const) {
    const { input, output, text } = terminal();
    await expect(authCommand(location, { reset, explicitConfig }, input, output)).rejects.toThrow(
      '配置',
    );
    expect(text()).toBe('');
    await expect(readFile(location.config)).rejects.toMatchObject({ code: 'ENOENT' });
  }
  const { input, output, text } = terminal();
  const password = '  示例密码🙂 abcd 1234  ';
  input.write(`${password}\r${password}\r`);
  const result = await authCommand(
    location,
    { reset: false, explicitConfig: false },
    input,
    output,
  );
  expect(result).toMatch(/config.json.*auth.mode.*password.*重启/);
  const config = await readFile(location.config, 'utf8');
  expect(JSON.parse(config).auth).toBeUndefined();
  expect(config + result + text()).not.toContain(password);
  const store = new LoginStore(join(location.home, 'data'));
  try {
    await expect(store.login(password, 'fixture', false)).resolves.toHaveProperty('session');
  } finally {
    store.close();
  }
});

it('resets the selected instance only after confirmation, revoking live sessions and passkeys', async () => {
  const { home } = await instance();
  const location = paths(join(home, 'custom.json'));
  const config = JSON.stringify({ dataDir: './selected', auth: { mode: 'password' } });
  await writeFile(location.config, config);
  const { logger, records } = captureLogger();
  const create = logging.createLogging;
  vi.spyOn(logging, 'createLogging').mockImplementation(async (options) => ({
    ...(await create(options)),
    logger,
  }));
  let transcript = '';
  const run = async (reset: boolean, password: string, confirmation = password) => {
    const { input, output, text } = terminal();
    input.write(`${password}\r${confirmation}\r`);
    try {
      const result = await authCommand(location, { reset, explicitConfig: true }, input, output);
      transcript += result;
      return result;
    } finally {
      transcript += text();
      expect(input.isRaw).toBe(false);
    }
  };
  const original = 'SECRET_INITIAL_PASSWORD';
  const replacement = 'SECRET_RECOVERY_PASSWORD';
  await expect(run(false, original)).resolves.toContain('--config');
  const active = new LoginStore(join(home, 'selected'));
  try {
    const { session, token } = await active.login(original, 'fixture', true);
    active.addPasskey(session.id, {
      id: 'fixture',
      name: 'Fixture',
      rpId: 'localhost',
      publicKey: 'dGVzdA',
      counter: 0,
      createdAt: Date.now(),
    });
    await expect(run(false, replacement)).rejects.toThrow('covro auth reset');
    await expect(run(true, replacement, original)).rejects.toThrow('不一致');
    await expect(run(true, '🙂'.repeat(14))).rejects.toThrow('15–256');
    await expect(run(true, 'a'.repeat(257))).rejects.toThrow('15–256');
    expect(active.session(token)).toBeDefined();
    expect(active.passkeys()).toHaveLength(1);
    await expect(run(true, replacement)).resolves.toMatch(/注销.*通行密钥/);
    expect(transcript).toMatch(/将注销.*通行密钥.*Ctrl\+C/);
    expect(active.session(token)).toBeUndefined();
    expect(active.passkeys()).toEqual([]);
    await expect(active.login(original, 'fixture', false)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    await expect(active.login(replacement, 'fixture', false)).resolves.toHaveProperty('session');
    expect(await readFile(location.config, 'utf8')).toBe(config);
    const completed = records.find((r) => r.event === 'auth_cli.finished' && r.kind === 'reset');
    expect(completed).toMatchObject({ outcome: 'succeeded', operationId: expect.any(String) });
    expect(records).toContainEqual(
      expect.objectContaining({
        event: 'auth_cli.started',
        operationId: completed?.operationId,
      }),
    );
    expect(records).toContainEqual(
      expect.objectContaining({
        event: 'login.reset',
        operationId: completed?.operationId,
        outcome: 'success',
      }),
    );
    expect(records).toContainEqual(
      expect.objectContaining({
        event: 'auth_cli.failed',
        outcome: 'failed',
        errorCode: 'PASSWORD_MISMATCH',
      }),
    );
    for (const secret of ['SECRET', token, home])
      expect(transcript + JSON.stringify(records)).not.toContain(secret);
  } finally {
    active.close();
  }
});
