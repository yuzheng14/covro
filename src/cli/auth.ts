import { randomUUID } from 'node:crypto';
import { loggingOptions } from '../logging/config.js';
import { withLogContext } from '../logging/context.js';
import { errorFields } from '../logging/fields.js';
import { createLogging } from '../logging/logger.js';
import { loadConfig } from '../server/config.js';
import { LoginStore } from '../server/login/store.js';
import { AppError } from '../shared/errors.js';
import { readPassword, type PasswordInput } from './password.js';
import { ensureConfig, packageInfo, type CovroPaths } from './paths.js';

async function authConfig(location: CovroPaths, createDefault: boolean) {
  const options = { configPath: location.config, development: false };
  try {
    return await loadConfig(options);
  } catch (error) {
    if (!createDefault || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    await ensureConfig(location);
    return loadConfig(options);
  }
}

// The CLI entry prints error messages. Never forward raw config, file or database errors.
function authFailure(stage: string, error: unknown) {
  if (stage === 'config')
    return new Error('无法读取实例配置。请检查 config.json 或 --config 指定的文件。');
  if (error instanceof AppError) {
    if (error.code === 'WEAK_PASSWORD') return new Error('密码长度须为 15–256 个字符。');
    if (error.code === 'AUTH_ALREADY_CONFIGURED')
      return new Error('已设置管理员密码。如需恢复，请对同一实例运行 covro auth reset。');
    if (stage === 'prompt') return error;
  }
  return new Error('无法设置管理员密码。请检查实例数据目录和日志。');
}

export async function authCommand(
  location: CovroPaths,
  { reset, explicitConfig }: { reset: boolean; explicitConfig: boolean },
  input: PasswordInput = process.stdin,
  output: NodeJS.WritableStream & { isTTY?: boolean } = process.stderr,
) {
  if (!input.isTTY || !output.isTTY || typeof input.setRawMode !== 'function')
    throw new Error('请在 Covro 主机的交互式终端中输入密码。');
  const logging = await createLogging(loggingOptions(location.logs, packageInfo.version));
  const logger = logging.logger.child({ component: 'auth_cli', kind: reset ? 'reset' : 'init' });
  const started = performance.now();
  return withLogContext({ operationId: randomUUID() }, async () => {
    let stage = 'config';
    logger.info('auth_cli.started');
    try {
      const config = await authConfig(location, !reset && !explicitConfig);
      stage = 'store';
      const store = new LoginStore(config.dataDir, logger);
      try {
        if (!reset && store.configured())
          throw new AppError('AUTH_ALREADY_CONFIGURED', '已设置管理员密码。');
        if (reset) output.write('重置密码将注销所有设备并删除全部通行密钥。按 Ctrl+C 取消。\n');
        stage = 'prompt';
        const password = await readPassword(input, (text) => output.write(text));
        stage = 'save';
        await store.setPassword(password, reset);
      } finally {
        store.close();
      }
      logger.info('auth_cli.finished', {
        outcome: 'succeeded',
        durationMs: Math.round(performance.now() - started),
      });
      if (reset) return '管理员密码已重置。所有设备已注销，全部通行密钥已删除。';
      const file = explicitConfig ? '--config 指定的配置文件' : 'config.json';
      return `管理员密码已初始化。请在 ${file} 中将 auth.mode 设为 "password"，然后重启 Covro。`;
    } catch (error) {
      logger.warn('auth_cli.failed', {
        stage,
        outcome: 'failed',
        durationMs: Math.round(performance.now() - started),
        ...errorFields(error),
      });
      throw authFailure(stage, error);
    } finally {
      await logging.close();
    }
  });
}
