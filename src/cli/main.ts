import { readLogs, parseSince, validateQuery, type LogQuery } from './logs.js';
import { argumentEntries, authUsage, unknownArgument } from './help.js';
import type { LogLevel } from '../logging/logger.js';
import { backupCommand } from './backup.js';
import type { UpdateStatus } from '../shared/updates.js';
import { join } from 'node:path';
import { control, isNotRunning, lastServiceRestart } from './control.js';
import { startBackground as startManagedBackground, stopBackground } from './background.js';
import { randomUUID } from 'node:crypto';
import { ensureConfig, packageInfo, packageRoot, paths, type CovroPaths } from './paths.js';
import { restartHandoffEnv } from './service-restart.js';
import { runDaemon } from './daemon.js';
import { service } from './service.js';
import { UpdateManager } from '../updates/manager.js';
import { loadConfig } from '../server/config.js';

export function parseArguments(args: string[]) {
  const positional: string[] = [];
  let unknown: string | undefined;
  let configPath: string | undefined;
  let channel: 'stable' | 'beta' | 'dev' | undefined;
  let confirm: string | undefined;
  let recoveryDataDir: string | undefined;
  const logQuery: LogQuery = {};
  let allowDowngrade = false;
  let allowUnverifiedCodex = false;
  for (const [arg, value] of argumentEntries(args)) {
    if (arg === '--follow') logQuery.follow = true;
    else if (arg === '--json') logQuery.json = true;
    else if (arg === '--thread' && value) logQuery.thread = value;
    else if (arg === '--event' && value) logQuery.event = value;
    else if (arg === '--level' && value) logQuery.level = value as LogLevel;
    else if (arg === '--since' && value) logQuery.since = parseSince(value);
    else if (arg === '--lines' && value) logQuery.lines = Number(value);
    else if (arg === '--config' && value) configPath = value;
    else if (arg === '--channel' && ['stable', 'beta', 'dev'].includes(value ?? ''))
      channel = value as typeof channel;
    else if (arg === '--confirm' && value) confirm = value;
    else if (arg === '--data-dir' && value) recoveryDataDir = value;
    else if (arg === '--allow-downgrade') allowDowngrade = true;
    else if (arg === '--allow-unverified-codex') allowUnverifiedCodex = true;
    else if (arg.startsWith('-') && arg !== '--version') unknown ??= arg;
    else positional.push(arg);
  }
  const [command = 'start', subcommand, backupId] = positional;
  if (unknown) throw unknownArgument(command, unknown);
  if (
    positional.length >
    (command === 'backup' ? 3 : ['auth', 'service', 'update'].includes(command) ? 2 : 1)
  )
    throw new Error('Too many arguments');
  if (command === 'auth' && subcommand !== 'init' && subcommand !== 'reset')
    throw new Error(authUsage);
  if (Object.keys(logQuery).length && command !== 'logs')
    throw new Error('Log options require covro logs');
  validateQuery(logQuery);
  if ((channel || allowDowngrade || allowUnverifiedCodex) && command !== 'update')
    throw new Error('升级选项仅用于 update');
  if ((confirm || recoveryDataDir) && command !== 'backup')
    throw new Error('恢复选项仅用于 backup');
  if (confirm && subcommand !== 'restore') throw new Error('--confirm 仅用于 backup restore');
  return {
    command,
    backupId,
    confirm,
    recoveryDataDir,
    subcommand,
    channel,
    allowDowngrade,
    allowUnverifiedCodex,
    logQuery,
    explicitConfig: configPath !== undefined,
    location: paths(configPath),
  };
}

export async function startBackground(location: CovroPaths) {
  try {
    return await control(location, 'status');
  } catch (error) {
    if (!isNotRunning(error)) throw error;
  }
  await ensureConfig(location);
  return startManagedBackground(location, join(packageRoot, 'bin/covro.mjs'));
}

export async function runCommand(args: string[]) {
  const {
    command,
    subcommand,
    backupId,
    confirm,
    recoveryDataDir,
    channel,
    allowDowngrade,
    allowUnverifiedCodex,
    location,
    explicitConfig,
    logQuery,
  } = parseArguments(args);
  if (command === '--version') {
    console.log(packageInfo.version);
    return;
  }
  if (command === 'auth') {
    const { authCommand } = await import('./auth.js');
    console.log(await authCommand(location, { reset: subcommand === 'reset', explicitConfig }));
  } else if (command === 'backup') {
    console.log(
      JSON.stringify(
        await backupCommand(location, subcommand, backupId, confirm, recoveryDataDir),
        null,
        2,
      ),
    );
  } else if (command === 'start')
    console.log(JSON.stringify(await startBackground(location), null, 2));
  else if (command === 'run') {
    if (!process.env[restartHandoffEnv]) await ensureConfig(location);
    await runDaemon(location.config);
  } else if (command === 'update') {
    if (subcommand === 'repair') {
      const config = await loadConfig({ configPath: location.config, development: false });
      const manager = new UpdateManager(location, config.dataDir);
      console.log(JSON.stringify(await manager.repair(), null, 2));
      return;
    }
    if (subcommand && subcommand !== 'status') throw new Error('未知升级命令');
    await startBackground(location);
    let codexConfirmation;
    if (allowUnverifiedCodex && !subcommand) {
      const checked = await control<UpdateStatus>(location, 'update-check', { channel });
      const candidate = checked.available;
      if (candidate?.codex.status === 'unverified' && candidate.codex.version)
        codexConfirmation = { version: candidate.codex.version, target: candidate.version };
    }
    console.log(
      JSON.stringify(
        await control(
          location,
          subcommand === 'status' ? 'update-check' : 'update',
          subcommand === 'status'
            ? { channel }
            : { clientOperationId: randomUUID(), channel, allowDowngrade, codexConfirmation },
        ),
        null,
        2,
      ),
    );
  } else if (command === 'status' || command === 'stop' || command === 'doctor') {
    try {
      if (command === 'stop') {
        await stopBackground(location);
        console.log('Covro 已停止');
      } else console.log(JSON.stringify(await control(location, command), null, 2));
    } catch (error) {
      if (!isNotRunning(error)) throw error;
      const restart = command === 'status' ? await lastServiceRestart(location) : undefined;
      if (restart) console.log(JSON.stringify({ running: false, restart }, null, 2));
      else console.log('Covro 未运行');
    }
  } else if (command === 'logs') {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    try {
      await readLogs(
        location.logs,
        logQuery,
        async (line) => {
          await new Promise<void>((resolve, reject) =>
            process.stdout.write(line + '\n', (error) => (error ? reject(error) : resolve())),
          );
        },
        controller.signal,
      );
    } finally {
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
    }
  } else if (command === 'service' && ['install', 'uninstall'].includes(subcommand ?? '')) {
    await service(location, subcommand === 'install');
    console.log(subcommand === 'install' ? '已启用 Covro 登录自启' : '已取消 Covro 登录自启');
  } else throw new Error('未知命令，运行 covro --help 查看用法');
}
