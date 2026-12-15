import { createHash, randomUUID } from 'node:crypto';
import { constants, renameSync } from 'node:fs';
import { access, lstat, open, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import lockfile from 'proper-lockfile';
import { z } from 'zod';
import { AppError } from '../shared/errors.js';
import type { GatewayConfig, GatewayConfigSnapshot } from '../shared/gateway-config.js';
import { configSource, parseConfig, parseFileConfig, type AppConfig } from './config.js';
import { assertWorkDir } from './project-paths.js';

const saveSchema = z
  .object({ revision: z.string().regex(/^[a-f0-9]{64}$/), config: z.unknown() })
  .strict();
const importSchema = z.object({ config: z.unknown() }).strict();
const revision = (text: string) => createHash('sha256').update(text).digest('hex');
const same = isDeepStrictEqual;
export const MAX_CONFIG_BYTES = 256 * 1024;

/** Service settings apply on restart; workDir applies immediately to future imports. */
export class ConfigStore {
  private readonly source;
  private readonly running: GatewayConfig;
  get workDir() {
    return this.running.workDir;
  }
  constructor(config: AppConfig) {
    this.source = configSource(config);
    const { demo: _demo, ...running } = config;
    this.running = structuredClone(running);
  }

  private async read() {
    if (!this.source)
      throw new AppError('CONFIG_UNAVAILABLE', '此实例未指定配置文件，无法管理服务配置。', 503);
    try {
      const stat = await lstat(this.source.path);
      if (stat.size > MAX_CONFIG_BYTES)
        throw new AppError('INVALID_CONFIG', '配置文件不能超过 256 KiB。');
      const text = await readFile(this.source.path, 'utf8');
      if (Buffer.byteLength(text) > MAX_CONFIG_BYTES)
        throw new AppError('INVALID_CONFIG', '配置文件不能超过 256 KiB。');
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        throw new AppError('INVALID_CONFIG', '配置文件不是有效的 JSON，请先修复文件。');
      }
      return { saved: parseFileConfig(value), revision: revision(text), stat };
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        'CONFIG_READ_FAILED',
        '无法读取启动时指定的配置文件，请检查文件和权限。',
        503,
      );
    }
  }

  async snapshot(): Promise<GatewayConfigSnapshot> {
    const file = await this.read();
    let readOnlyReason: string | undefined;
    if (!file.stat.isFile())
      readOnlyReason = '软链接或特殊配置文件只支持查看和导出，请直接编辑源文件。';
    else {
      try {
        await access(this.source!.path, constants.W_OK);
        await access(dirname(this.source!.path), constants.W_OK);
      } catch {
        readOnlyReason = '配置文件或所在目录不可写，请调整服务进程的文件权限。';
      }
    }
    const { demo: _demo, ...effective } = parseConfig(
      file.saved,
      this.source!.path,
      this.source!.development,
    );
    return {
      path: this.source!.path,
      revision: file.revision,
      saved: file.saved,
      running: structuredClone(this.running),
      restartRequired: !same(effective, this.running),
      writable: !readOnlyReason,
      ...(readOnlyReason ? { readOnlyReason } : {}),
    };
  }

  async previewImport(input: unknown) {
    const imported = parseFileConfig(importSchema.parse(input).config);
    const { saved } = await this.read();
    const protectedAuth = saved.auth.mode === 'password' || imported.auth.mode === 'password';
    const preserved = (
      ['dataDir', 'projects', ...(protectedAuth ? ['auth' as const] : [])] as const
    ).filter((key) => !same(imported[key], saved[key]));
    return {
      config: {
        ...imported,
        ...(protectedAuth ? { auth: saved.auth } : {}),
        dataDir: saved.dataDir,
        projects: saved.projects,
      },
      preserved,
    };
  }

  async export() {
    return (await this.read()).saved;
  }

  async save(input: unknown): Promise<GatewayConfigSnapshot> {
    const parsed = saveSchema.parse(input);
    return this.write(parsed.revision, parseFileConfig(parsed.config));
  }

  // Only the login router can supply the credential check. A request cannot
  // bundle an origin, listener, data directory or other edit with a mode change.
  async changeLogin(expected: string, mode: 'local' | 'password', authorize: () => void) {
    const { saved } = await this.read();
    const config = parseFileConfig({ ...saved, auth: { mode } });
    return this.write(expected, config, authorize);
  }

  private async write(expected: string, config: GatewayConfig, authorize?: () => void) {
    const initial = await this.snapshot();
    if (!initial.writable) throw new AppError('CONFIG_READ_ONLY', initial.readOnlyReason!, 409);
    let release: (() => Promise<void>) | undefined;
    const temporary = join(dirname(this.source!.path), `.codex-config-${randomUUID()}.tmp`);
    try {
      try {
        release = await lockfile.lock(this.source!.path, { realpath: false, retries: 0 });
      } catch {
        throw new AppError('CONFIG_BUSY', '配置正在被其他操作保存，请稍后重试。', 409);
      }
      const current = await this.snapshot();
      if (!current.writable) throw new AppError('CONFIG_READ_ONLY', current.readOnlyReason!, 409);
      if (current.revision !== expected)
        throw new AppError(
          'CONFIG_CONFLICT',
          '配置文件已被其他页面或程序修改。请重新读取后再保存。',
          409,
        );
      if (authorize) {
        if (
          current.saved.auth.mode !== this.running.auth.mode ||
          current.saved.auth.mode === 'cloudflare-access' ||
          current.saved.auth.mode === config.auth.mode ||
          current.restartRequired
        )
          throw new AppError('CONFIG_CONFLICT', 'Apply pending settings first', 409);
      } else if ((config.auth.mode === 'password') !== (current.saved.auth.mode === 'password'))
        throw new AppError(
          'CONFIG_PROTECTED',
          'Use Sign-in & security to change password mode.',
          400,
        );
      if (
        config.dataDir !== current.saved.dataDir ||
        !same(config.projects, current.saved.projects)
      )
        throw new AppError(
          'CONFIG_PROTECTED',
          '数据目录不可在此修改；项目请使用项目管理功能。',
          400,
        );
      if (config.workDir && config.workDir !== current.saved.workDir) assertWorkDir(config.workDir);
      const contents = `${JSON.stringify(config, null, 2)}\n`;
      if (Buffer.byteLength(contents) > MAX_CONFIG_BYTES)
        throw new AppError('INVALID_CONFIG', '配置文件不能超过 256 KiB。');
      const file = await open(temporary, 'wx', 0o600);
      try {
        await file.writeFile(contents, 'utf8');
        await file.sync();
      } finally {
        await file.close();
      }
      // Catch external editors that changed the file while the temporary file was written.
      const latest = await this.snapshot();
      if (latest.revision !== current.revision || !latest.writable)
        throw new AppError('CONFIG_CONFLICT', '配置文件已发生变化，请重新读取后再保存。', 409);
      if (authorize) {
        // No await between the final credential check and the swap. If the
        // swap fails, the previous mode stays active and a newly stored
        // password must be verified on retry, never overwritten.
        authorize();
        renameSync(temporary, this.source!.path);
      } else await rename(temporary, this.source!.path);
      if (config.workDir) this.running.workDir = config.workDir;
      else delete this.running.workDir;
      return await this.snapshot();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(
        'CONFIG_WRITE_FAILED',
        '保存配置失败，请检查文件权限和磁盘空间后重试。',
        500,
      );
    } finally {
      await rm(temporary, { force: true });
      await release?.();
    }
  }
}
