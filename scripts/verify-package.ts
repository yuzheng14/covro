import { verifyLoggingWorker } from './verify-logging-worker.js';
import { verifyDatabaseContract } from './verify-database-contract.js';
import { npmPackageName } from '../src/shared/package.js';
import { verifyCompatibility } from './sync-compatibility.js';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
verifyCompatibility();
verifyDatabaseContract();
// npm uses a file reference for custom licenses. Check the release manifest after stamping.
const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as { license?: string };
assert.equal(manifest.license, 'SEE LICENSE IN LICENSE');
assert.match(readFileSync('LICENSE', 'utf8'), /^SPDX-License-Identifier: LicenseRef-MITNC-1\.1$/m);
const packed = JSON.parse(
  execFileSync('npm', ['pack', '--dry-run', '--json'], { encoding: 'utf8' }),
) as { name: string; files: { path: string }[] }[];
const artifact = packed[0];
if (artifact?.name !== npmPackageName) throw new Error('Unexpected package');
const files = artifact.files.map((entry) => entry.path);
for (const required of [
  'LICENSE',
  'NOTICE',
  'README.md',
  'bin/covro.mjs',
  'bin/process-darwin.js',
  'bin/process-windows.ps1',
  'dist/server/preview/processes.js',
  'dist/server/preview/windows.js',
  'dist/cli/entry.js',
  'dist/cli/help.js',
  'dist/cli/main.js',
  'dist/cli/codex-probe.js',
  'dist/codex/identity.js',
  'dist/updates/codex-target.js',
  'dist/codex/compatibility.js',
  'dist/shared/codex-compatibility.js',
  'dist/shared/package.js',
  'dist/server/main.js',
  'dist/logging/logger.js',
  'dist/logging/config.js',
  'dist/cli/logs.js',
  'dist/web/index.html',
  'dist/web/notification-worker.js',
  'dist/update-worker.cjs',
  'dist/drizzle/meta/_journal.json',
]) {
  if (!files.includes(required)) throw new Error(`Missing package artifact: ${required}`);
}
if (
  files.some(
    (filename) =>
      /(^|\/)(config\.local\.json|\.env(?:\..*)?|.*\.sqlite(?:-wal|-shm)?)$/.test(filename) ||
      filename.startsWith('tests/') ||
      filename.startsWith('src/') ||
      (filename.startsWith('bin/') &&
        !['bin/covro.mjs', 'bin/process-darwin.js', 'bin/process-windows.ps1'].includes(filename)),
  )
)
  throw new Error('Package contains local state or development source');
const sandbox = mkdtempSync(join(tmpdir(), 'covro-package-cli-'));
try {
  const env = {
    ...process.env,
    HOME: join(sandbox, 'home'),
    USERPROFILE: join(sandbox, 'home'),
    COVRO_HOME: join(sandbox, 'covro'),
    CODEX_HOME: join(sandbox, 'codex'),
  };
  const config = ['--config', join(sandbox, 'config.json')];
  // Help can only read its entry modules. The runtime, instance files, writes and subprocesses
  // are unavailable, even for commands that would otherwise start or modify an instance.
  const permissions = [
    '--permission',
    '--allow-fs-read=bin/covro.mjs',
    '--allow-fs-read=dist/cli/entry.js',
    '--allow-fs-read=dist/cli/help.js',
  ];
  function cli(args: string[], nodeArgs: string[] = []) {
    return spawnSync(process.execPath, [...nodeArgs, 'bin/covro.mjs', ...config, ...args], {
      env,
      encoding: 'utf8',
      timeout: 5000,
    });
  }
  for (const [command, expected] of [
    ['', 'Usage: covro [command] [global options]'],
    ['start', 'Start in the background'],
    ['run', 'Run in the foreground'],
    ['stop', 'Stop the background instance'],
    ['status', 'Show whether the instance is running'],
    ['doctor', 'GitHub credential access'],
    ['logs', '--lines <N>'],
    ['update', '--allow-unverified-codex'],
    ['update status', '--channel <CHANNEL>'],
    ['update repair', 'Recover an interrupted update'],
    ['backup', 'List backups (default subcommand)'],
    ['backup create', 'Use --data-dir only when the instance is stopped'],
    ['backup list', '--data-dir <DIR>'],
    ['backup verify', '<BACKUP_ID>'],
    ['backup restore', 'Without --confirm, preview the restore'],
    ['backup repair', 'Recover an interrupted backup restore'],
    ['service', 'Manage login startup on macOS and Linux'],
    ['service install', 'Enable login startup and start the instance'],
    ['service uninstall', 'Disable login startup and stop the installed service'],
  ] as const) {
    const args = command ? command.split(' ') : [];
    const short = cli([...args, '-h'], permissions);
    const long = cli([...args, '--help'], permissions);
    for (const result of [short, long]) {
      assert.ifError(result.error);
      assert.equal(result.status, 0, `${command || 'global'} help: ${result.stderr}`);
      assert.equal(result.stderr, '');
      assert.ok(result.stdout.includes(expected), result.stdout);
    }
    assert.equal(short.stdout, long.stdout);
    assert.ok(
      short.stdout.split('\n').every((line) => line.length <= 78),
      short.stdout,
    );
  }
  const restore = cli(
    ['backup', '--data-dir', join(sandbox, 'data'), 'restore', 'id', '--confirm', 'id', '-h'],
    permissions,
  );
  assert.equal(restore.status, 0, restore.stderr);
  assert.ok(restore.stdout.includes('Usage: covro backup restore <BACKUP_ID>'));
  const legacy = cli(['help'], permissions);
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.equal(legacy.stdout, cli(['--help'], permissions).stdout);
  const beforeConfigValue = cli(['start', '--config', '--help'], permissions);
  assert.equal(beforeConfigValue.status, 0, beforeConfigValue.stderr);
  assert.ok(beforeConfigValue.stdout.includes('Usage: covro start'));
  const typo = cli(['start', '--typo', '-h'], permissions);
  assert.equal(typo.status, 1);
  assert.equal(typo.stderr.trim(), 'Unknown argument: --typo');
  for (const [args, expected] of [
    [['start', '--typo'], 'Unknown argument: --typo'],
    [['logs', '--lines', '0'], '--lines must be between 1 and 10000'],
    [['update', '--channel', 'unknown'], 'Unknown argument: --channel'],
    [['update', 'unknown'], '未知升级命令'],
    [['service', 'unknown'], '未知命令'],
  ] as const) {
    const result = cli([...args]);
    assert.ifError(result.error);
    assert.equal(result.status, 1, args.join(' '));
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.includes(expected), result.stderr);
  }
  assert.deepEqual(readdirSync(sandbox), []);
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
console.log(
  `PASS: covro npm package includes ${files.length} intended files, side-effect-free CLI help, and argument validation`,
);

await verifyLoggingWorker();
