import { npmPackageName } from '../shared/package.js';
import { nullLogger, type Logger } from '../logging/logger.js';
import { errorFields } from '../logging/fields.js';
import { logContext } from '../logging/context.js';
import { CODEX_COMPATIBILITY } from '../codex/compatibility.js';
import {
  assessCodexCompatibility,
  requireCodexCompatibility,
} from '../shared/codex-compatibility.js';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { copyFile, mkdir, open } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import lockfile from 'proper-lockfile';
import { z } from 'zod';
import { AppError } from '../shared/errors.js';
import {
  automaticRepeat,
  automaticUpdateWaiting,
  releaseChannels,
  updateActive,
  updateCanCheck,
  type UpdateController,
  type UpdateSettings,
  type UpdateRun,
  type UpdateStatus,
  type ReleaseChannel,
} from '../shared/updates.js';
import { packageInfo, packageRoot, type CovroPaths } from '../cli/paths.js';
import { readJson, saveJson } from './files.js';
import { assertSameRelease, automaticCandidate } from './plan.js';
import {
  compareVersions,
  inspectInstallation,
  lookupAutomaticRelease,
  lookupRelease,
  releaseChannel,
  type Release,
} from './registry.js';
import {
  assertRuntime,
  resolveRuntimeTarget,
  runtimeChanged as changedRuntime,
  type RuntimeTarget,
} from './runtime.js';
import { runningRuntime } from '../cli/runtime.js';
import { launchRuntime, type LaunchRuntime } from '../cli/runtime-launch.js';
import {
  assertCodexTarget,
  probeRestartCodex,
  codexConfiguration,
  type CodexTarget,
} from './codex-target.js';
import { assertCodexIdentity, type CodexIdentity } from '../codex/identity.js';
const runtimeChanged = (target: Parameters<typeof changedRuntime>[0]) =>
  changedRuntime(target, runningRuntime());

const lockUpdateDirectory = (directory: string) =>
  lockfile.lock(directory, { retries: 0, stale: 10_000, update: 2_000 });

export const settingsSchema = z
  .object({ channel: z.enum(releaseChannels), automatic: z.boolean() })
  .strict();
export const updateRequestSchema = z
  .object({
    clientOperationId: z.uuid(),
    channel: z.enum(releaseChannels).optional(),
    allowDowngrade: z.boolean().optional(),
    codexConfirmation: z
      .object({ version: z.string().max(128), target: z.string().max(128) })
      .strict()
      .optional(),
  })
  .strict();
export interface UpdateContext {
  location: CovroPaths;
  dataDir: string;
  root: string;
  directory: string;
  target?: RuntimeTarget;
  reuseTarget?: boolean;
  source?: LaunchRuntime;
}
type UpdateCheck = Pick<
  UpdateStatus,
  'available' | 'automaticTarget' | 'automaticError' | 'checkError'
> & {
  checkedAt: number;
  runtime: { target?: RuntimeTarget; error?: string };
};

export class UpdateManager implements UpdateController {
  private settings: UpdateSettings = {
    channel:
      packageInfo.covroChannel ??
      (packageInfo.version?.includes('-dev.')
        ? 'dev'
        : packageInfo.version?.includes('-beta.')
          ? 'beta'
          : 'stable'),
    automatic: false,
  };
  private revision = 'initial';
  private mutations: Promise<unknown> = Promise.resolve();
  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const result = this.mutations.then(work);
    this.mutations = result.catch(() => {});
    return result;
  }
  private latestCheck?: UpdateCheck;
  private planCheck?: { id: string; result: UpdateCheck; fresh?: boolean };
  private lastCheckAt = 0;
  private checkGeneration = 0;
  private readonly manualChecks = new Map<string, Promise<UpdateStatus>>();
  private reason = '当前服务未通过 covro 启动，网页仅支持版本检测；升级请使用原部署方式。';
  private timer?: ReturnType<typeof setInterval>;
  private checking?: Promise<UpdateStatus>;
  private readonly network = new AbortController();
  readonly context?: UpdateContext;
  constructor(
    location?: CovroPaths,
    dataDir?: string,
    private readonly codexVersion: () => string | null = () => null,
    private readonly logger: Logger = nullLogger,
    private readonly codexIdentity: () => CodexIdentity | undefined = () => undefined,
  ) {
    if (location && dataDir)
      this.context = {
        location,
        dataDir,
        root: packageRoot,
        directory: join(
          location.home,
          'updates',
          createHash('sha256').update(packageRoot).digest('hex').slice(0, 16),
        ),
      };
  }
  async initialize() {
    if (!this.context) return;
    await this.loadDirectory();
    const saved = await readJson<unknown>(join(this.context.directory, 'settings.json'));
    if (saved !== undefined) this.settings = settingsSchema.parse(saved);
    this.revision =
      (await readJson<string>(join(this.context.directory, 'settings-revision.json'))) ?? 'initial';
    this.reason =
      process.platform === 'win32'
        ? 'Windows 暂不支持受管自动升级，请使用 npm 更新并重启。'
        : ((await inspectInstallation(this.context.root)) ?? '');
    this.timer = setInterval(
      () =>
        void this.automatic().catch((error: unknown) =>
          this.logger.warn('update.automatic_failed', errorFields(error)),
        ),
      30 * 60_000,
    );
    this.timer.unref();
    // No network request in the startup critical path.
    void this.automatic().catch((error: unknown) =>
      this.logger.warn('update.automatic_failed', errorFields(error)),
    );
  }
  private async loadDirectory() {
    if (!this.context) return;
    const saved = await readJson<{ directory: string }>(
      join(this.context.location.state, 'updates.json'),
    );
    if (saved) {
      const directory = resolve(saved.directory);
      if (!directory.startsWith(resolve(this.context.location.home, 'updates') + sep))
        throw new Error('升级记录目录不在 Covro 管理目录中');
      this.context.directory = directory;
    }
  }
  /** Share the package lock with update preparation and workers during a service restart. */
  async reserveServiceRestart() {
    if (!this.context) return;
    await mkdir(this.context.directory, { recursive: true, mode: 0o700 });
    const release = await lockUpdateDirectory(this.context.directory);
    try {
      if (!updateActive((await this.status()).run)) return release;
      throw new AppError('MAINTENANCE_BUSY', 'A Covro update is in progress', 409);
    } catch (error) {
      await release();
      throw error;
    }
  }
  /** The worker replaces this receipt atomically. Check it at scheduled turn admission. */
  isPending(): boolean {
    if (!this.context) return false;
    try {
      const run = JSON.parse(
        readFileSync(join(this.context.directory, 'run.json'), 'utf8'),
      ) as UpdateRun;
      return updateActive(run);
    } catch (error) {
      return (error as NodeJS.ErrnoException).code !== 'ENOENT';
    }
  }

  get subscribedChannel(): ReleaseChannel {
    return this.settings.channel;
  }

  async status(): Promise<UpdateStatus> {
    const run = await this.readRun();
    return this.snapshot(this.latestCheck, run);
  }
  private readRun() {
    return this.context
      ? readJson<UpdateRun>(join(this.context.directory, 'run.json'))
      : Promise.resolve(undefined);
  }
  private snapshot(check?: UpdateCheck, run?: UpdateRun): UpdateStatus {
    const target = check?.runtime.target;
    return {
      version: packageInfo.version ?? 'unknown',
      commit: packageInfo.covroCommit,
      source: 'npm',
      codex: assessCodexCompatibility(CODEX_COMPATIBILITY, this.codexVersion()),
      settings: this.settings,
      supported: !this.reason,
      unsupportedReason: this.reason || undefined,
      available: check?.available,
      automaticTarget:
        this.settings.automatic &&
        this.settings.channel === check?.automaticTarget?.requestedChannel
          ? check.automaticTarget
          : undefined,
      automaticError:
        this.settings.automatic && this.settings.channel === check?.available?.requestedChannel
          ? check.automaticError
          : undefined,
      checkedAt: check?.checkedAt,
      checkError: check?.checkError,
      run,
      runtime: {
        current: runningRuntime(),
        target: target,
        migration: Boolean(target && runtimeChanged(target)),
        error: check?.runtime.error,
      },
    };
  }
  private publishCheck(check: UpdateCheck) {
    if (!this.latestCheck || check.checkedAt > this.latestCheck.checkedAt) this.latestCheck = check;
  }
  async check(requestedChannel?: ReleaseChannel) {
    // Admit and publish under the same lock as plan freeze, but probe outside it.
    const { result } = await this.serialize(async () => {
      const run = await this.readRun();
      if (!updateCanCheck(run))
        throw new AppError('UPDATE_PLAN_FIXED', '升级事务已开始，请等待完成后检查更新', 409);
      const channel = automaticUpdateWaiting(run)
        ? this.settings.channel
        : (requestedChannel ?? this.settings.channel);
      const generation = this.checkGeneration;
      const key = `${generation}:${run?.id ?? ''}:${channel}`;
      const existing = this.manualChecks.get(key);
      if (existing) return { result: existing };
      const result = this.probe(channel)
        .then((check) =>
          this.serialize(async () => {
            const current = await this.readRun();
            if (
              generation === this.checkGeneration &&
              run?.id === current?.id &&
              updateCanCheck(current)
            ) {
              this.publishCheck(check);
              const candidate = check.automaticTarget;
              // A failed or empty manual check is retryable while the worker is waiting.
              // The worker still makes a fresh, authoritative check before installation.
              if (
                current &&
                candidate &&
                !check.checkError &&
                !check.runtime.error &&
                compareVersions(candidate.version, current.target) >= 0 &&
                candidate.requestedChannel === current.channel &&
                (await this.isCurrentAutomaticPlan(current)) &&
                (this.planCheck?.id !== current.id ||
                  check.checkedAt > this.planCheck.result.checkedAt)
              )
                this.planCheck = { id: current.id, result: check };
            }
            return this.snapshot(this.latestCheck, current);
          }),
        )
        .finally(() => this.manualChecks.delete(key));
      this.manualChecks.set(key, result);
      return { result };
    });
    return result;
  }
  private async probe(channel: ReleaseChannel): Promise<UpdateCheck> {
    const checkedAt = (this.lastCheckAt = Math.max(Date.now(), this.lastCheckAt + 1));
    const started = performance.now();
    this.logger.debug('update.check_started');
    let target: RuntimeTarget | undefined;
    let runtimeError: string | undefined;
    let codexTarget: CodexTarget | undefined;
    let codexError: string | undefined;
    let available: UpdateStatus['available'];
    let automaticTarget: UpdateStatus['automaticTarget'];
    let automaticError: string | undefined;
    let checkError: string | undefined;
    if (this.context && !this.reason) {
      try {
        target = await resolveRuntimeTarget();
        const currentLaunch = await launchRuntime(this.context.location, runningRuntime().entry);
        if (
          currentLaunch.node !== process.execPath ||
          currentLaunch.entry !== runningRuntime().entry
        )
          throw new Error('保存的启动来源与当前实例不一致，请核对实例后重试。');
        try {
          codexTarget = await probeRestartCodex(
            this.context.location,
            this.context.root,
            target,
            currentLaunch,
          );
        } catch (error) {
          codexError = (error as Error).message;
        }
      } catch (error) {
        runtimeError = (error as Error).message;
      }
    }
    try {
      const local = target && runtimeChanged(target) ? target : undefined;
      let latest: Awaited<ReturnType<typeof lookupRelease>> | undefined;
      try {
        latest = await lookupRelease(channel, this.network.signal);
      } catch (error) {
        if (!local) throw error;
        checkError = error instanceof Error ? error.message : '无法检查更新';
      }
      const useLocal = local && (!latest || compareVersions(local.version, latest.version) >= 0);
      const automatic = this.settings.automatic && channel === this.settings.channel;
      let localCodex: CodexTarget | undefined;
      let localError: string | undefined;
      if (
        this.context &&
        local &&
        !runtimeError &&
        (useLocal || (automatic && compareVersions(local.version, packageInfo.version) > 0))
      ) {
        try {
          localCodex = await probeRestartCodex(
            this.context.location,
            this.context.root,
            local,
            undefined,
            local.root,
          );
        } catch (error) {
          localError = (error as Error).message;
        }
      }
      const candidate = (release: Release, reuse: boolean) => {
        const restart = reuse ? localCodex : codexTarget;
        const error = reuse ? localError : codexError;
        return {
          version: release.version,
          requestedChannel: channel,
          channel: release.channel,
          commit: release.covroCommit ?? release.gitHead,
          preinstalled: (reuse && release.version !== latest?.version) || undefined,
          downgrade: compareVersions(release.version, packageInfo.version) < 0,
          codex: {
            ...assessCodexCompatibility(
              release.covroCodex,
              restart?.identity.version ?? null,
              'restart',
            ),
            ...(error ? { reason: error } : {}),
          },
          codexTarget: restart,
          codexError: error,
        };
      };
      if (useLocal)
        available = candidate(
          { ...local, name: npmPackageName, channel: releaseChannel(local.version) ?? 'stable' },
          true,
        );
      else if (latest) available = candidate(latest, false);
      if (!available) throw new Error('未找到可用版本');
      if (automatic && latest && target && !runtimeError && !checkError && codexTarget) {
        try {
          if (target.root === runningRuntime().root && target.version !== packageInfo.version)
            throw new Error('当前安装版本已变化，请重新检查更新');
          const selected = await lookupAutomaticRelease(
            latest,
            {
              installed: packageInfo.version,
              codex: codexTarget.identity.version,
              local: local && { ...local, codex: localCodex?.identity.version },
            },
            this.network.signal,
          );
          if (selected) automaticTarget = candidate(selected, local?.version === selected.version);
        } catch (error) {
          // Keep the manual result and its confirmation identity independent of history errors.
          automaticError = '无法确认自动升级版本，请重新检查更新';
          this.logger.warn('update.automatic_check_failed', {
            ...errorFields(error),
            durationMs: Math.round(performance.now() - started),
          });
        }
      }
    } catch (error) {
      available = undefined;
      checkError = error instanceof Error ? error.message : '无法检查更新';
      this.logger.warn('update.check_failed', {
        ...errorFields(error),
        durationMs: Math.round(performance.now() - started),
      });
    }
    this.logger.debug('update.check_finished', {
      outcome: checkError || automaticError ? 'failed' : 'succeeded',
      durationMs: Math.round(performance.now() - started),
    });
    return {
      checkedAt,
      available,
      automaticTarget,
      automaticError,
      checkError,
      runtime: { target, error: runtimeError },
    };
  }
  async configure(input: UpdateSettings) {
    if (!this.context || this.reason) throw new AppError('UPDATE_UNSUPPORTED', this.reason, 409);
    return this.serialize(async () => {
      const run = (await this.status()).run;
      if (updateActive(run) && (!run?.automatic || run.transactionStartedAt))
        throw new AppError('UPDATE_PLAN_FIXED', '升级事务已开始，请等待完成后更改设置', 409);
      const next = settingsSchema.parse(input);
      const revision = crypto.randomUUID();
      await saveJson(join(this.context!.directory, 'settings-revision.json'), revision);
      await saveJson(join(this.context!.directory, 'settings.json'), next);
      if (
        next.channel !== this.settings.channel &&
        this.latestCheck?.available?.requestedChannel !== next.channel
      )
        this.latestCheck = undefined;
      this.settings = next;
      this.revision = revision;
      this.checkGeneration++;
      return this.status();
    });
  }
  private async assertAutomaticPlan(run: UpdateRun) {
    if (!automaticUpdateWaiting(run))
      throw new AppError('UPDATE_PLAN_FIXED', '升级已开始或不是自动升级计划', 409);
    if (!(await this.isCurrentAutomaticPlan(run)))
      throw new AppError('UPDATE_PLAN_CANCELLED', '自动升级计划已取消或设置已变化', 409);
  }
  private async isCurrentAutomaticPlan(run: UpdateRun) {
    return (
      automaticUpdateWaiting(run) &&
      this.settings.automatic &&
      this.settings.channel === run.channel &&
      this.revision === run.automatic?.revision &&
      !(await readJson(join(this.context!.directory, `cancel-${run.id}.json`)))
    );
  }
  async cancel(id: string) {
    z.uuid().parse(id);
    return this.serialize(async () => {
      const run = (await this.status()).run;
      if (!run || run.id !== id) throw new AppError('UPDATE_PLAN_CHANGED', '升级计划已变化', 409);
      // A retry of an acknowledged cancellation is harmless.
      if (run.phase === 'cancelled') return this.status();
      if (!run.automatic || run.transactionStartedAt || run.phase !== 'waiting')
        throw new AppError('UPDATE_PLAN_FIXED', '升级已开始，不能取消事务', 409);
      await saveJson(join(this.context!.directory, `cancel-${id}.json`), { cancelled: true });
      this.checkGeneration++;
      return this.status();
    });
  }
  async automaticPlan(id: string, fresh = false) {
    const run = await this.readRun();
    if (!run || run.id !== id) throw new Error('升级计划已变化');
    await this.assertAutomaticPlan(run);
    const cached = this.planCheck?.id === id ? this.planCheck.result : undefined;
    if (!fresh && cached) return this.snapshot(cached, run);
    const check = await this.probe(run.channel);
    return this.serialize(async () => {
      const current = await this.readRun();
      if (!current || current.id !== id) throw new Error('升级计划已变化');
      await this.assertAutomaticPlan(current);
      const latest = this.planCheck?.id === id ? this.planCheck.result : undefined;
      if (latest && latest.checkedAt > check.checkedAt) return this.snapshot(latest, current);
      this.planCheck = { id, result: check, fresh };
      if (!this.manualChecks.size) this.publishCheck(check);
      return this.snapshot(check, current);
    });
  }
  async freezeAutomatic(id: string, checkedAt: number, readiness: () => { ready: boolean }) {
    return this.serialize(async () => {
      const run = await this.readRun();
      if (!run || run.id !== id) throw new Error('升级计划已变化');
      await this.assertAutomaticPlan(run);
      const status = this.snapshot(this.planCheck?.id === id ? this.planCheck.result : undefined);
      const candidate = status.automaticTarget;
      const target = status.runtime?.target as RuntimeTarget | undefined;
      if (
        !this.planCheck?.fresh ||
        checkedAt !== status.checkedAt ||
        !candidate ||
        JSON.stringify(candidate) !== JSON.stringify(run.candidate) ||
        JSON.stringify(target) !== JSON.stringify(run.runtime?.target)
      )
        return { ready: false };
      const pinned = automaticCandidate(status, run);
      if (
        run.target !== pinned.target ||
        run.commit !== pinned.commit ||
        run.sourceChannel !== pinned.sourceChannel ||
        JSON.stringify(run.codex) !== JSON.stringify(pinned.codex)
      )
        throw new Error('升级计划版本或来源与检查结果不一致');
      const context = await readJson<UpdateContext>(join(this.context!.directory, 'context.json'));
      if (!context?.source || !target) throw new Error('缺少升级运行环境');
      const reuseTarget =
        runtimeChanged(target) &&
        target.root !== context.root.replace(/\/$/, '') &&
        target.version === candidate.version;
      const restart = await probeRestartCodex(
        context.location,
        context.root,
        target,
        context.source,
        reuseTarget ? target.root : context.root,
      );
      assertCodexTarget(restart, pinned.codex.target);
      if (!readiness().ready) return { ready: false };
      // Serialize the durable freeze with configure/cancel. No channel retargeting after this point.
      await saveJson(join(this.context!.directory, 'context.json'), {
        ...context,
        target,
        reuseTarget,
      });
      const frozen: UpdateRun = {
        ...run,
        ...pinned,
        phase: 'installing',
        message: '正在安装候选 npm 包',
        transactionStartedAt: Date.now(),
        updatedAt: Date.now(),
      };
      await saveJson(join(this.context!.directory, 'run.json'), frozen);
      this.logger.info('update.plan_frozen', {
        updateId: id,
        operationId: id,
        version: pinned.target,
        codexVersion: pinned.codex.version,
        outcome: 'succeeded',
        durationMs: Date.now() - run.startedAt,
      });
      return { ready: true, run: frozen };
    });
  }
  async activationPending() {
    const run = (await this.status()).run;
    if (
      run &&
      !run.committed &&
      ['failed', 'rolledBack'].includes(run.phase) &&
      (run.from !== packageInfo.version || (run.runtime && runtimeChanged(run.runtime.from)))
    )
      throw new Error(
        '上次升级尚未完成恢复；请运行 covro update repair 后再启动，避免写入未激活版本。',
      );
    if (run && !run.committed && run.phase === 'stopping')
      throw new Error('升级正在切换安装，请等待升级完成；不要并行启动服务。');
    if (run && !run.committed && run.phase === 'verifying') {
      if (run.target !== packageInfo.version)
        throw new Error('升级候选身份不匹配，请运行 covro update repair');
      if (run.runtime) assertRuntime(runningRuntime(), run.runtime.target);
      return true;
    }
    return false;
  }
  async commitActivation(id: string) {
    if (!this.context) throw new Error('当前不是受管安装');
    const run = (await this.status()).run;
    if (!run || run.id !== id || run.phase !== 'verifying' || run.target !== packageInfo.version)
      throw new Error('升级记录、版本或运行状态不匹配');
    if (run.runtime) assertRuntime(runningRuntime(), run.runtime.target);
    if (!run.codex || run.codex.version !== this.codexVersion())
      throw new Error('Codex 版本在升级期间发生变化或缺少校验记录，拒绝激活');
    if (run.codex.target) {
      assertCodexIdentity(this.codexIdentity(), run.codex.target.identity);
      if (
        (await codexConfiguration(this.context.location.config)) !== run.codex.target.configuration
      )
        throw new Error('Codex 配置在升级期间变化，拒绝激活');
    }
    requireCodexCompatibility(
      CODEX_COMPATIBILITY,
      this.codexVersion(),
      run.codex.confirmedUnverified,
    );
    this.settings = { ...this.settings, channel: run.channel };
    await saveJson(join(this.context.directory, 'settings.json'), this.settings);
    await saveJson(join(this.context.directory, 'run.json'), {
      ...run,
      committed: true,
      phase: 'succeeded',
      message: '升级成功，服务已恢复',
      updatedAt: Date.now(),
      runtime: run.runtime ? { ...run.runtime, actual: runningRuntime() } : undefined,
    });
  }
  async start(
    input: z.infer<typeof updateRequestSchema>,
    automatic?: UpdateStatus['automaticTarget'],
  ) {
    const request = updateRequestSchema.parse(input);
    const automaticRevision = this.revision;
    if (!this.context || this.reason) throw new AppError('UPDATE_UNSUPPORTED', this.reason, 409);
    await mkdir(this.context.directory, { recursive: true, mode: 0o700 });
    let releaseLock: () => Promise<void>;
    try {
      releaseLock = await lockUpdateDirectory(this.context.directory);
    } catch {
      return this.status();
    }
    try {
      const before = await this.status();
      if (
        await readJson(
          join(this.context.directory, 'requests', `${request.clientOperationId}.json`),
        )
      )
        return before;
      if (before.run?.id === request.clientOperationId) return before;
      if (updateActive(before.run)) {
        if (Date.now() - before.run!.updatedAt > 120_000)
          throw new AppError(
            'UPDATE_INTERRUPTED',
            '上次升级进程已失联。请使用 covro update repair 恢复，保留当前安装和备份。',
            409,
          );
        return before;
      }
      const channel = request.channel ?? this.settings.channel;
      const generation = this.checkGeneration;
      const result = await this.probe(channel);
      if (generation === this.checkGeneration) this.publishCheck(result);
      const checked = this.snapshot(result);
      const target = checked.runtime?.target as RuntimeTarget | undefined;
      if (
        automatic &&
        (!this.settings.automatic ||
          channel !== this.settings.channel ||
          automaticRevision !== this.revision)
      )
        return this.status();
      const candidate = automatic ? checked.automaticTarget : checked.available;
      if (automatic) {
        if (!candidate || automaticRepeat(before.run, candidate)) return this.status();
        assertSameRelease(automatic, candidate);
      }
      if (checked.runtime?.error || !target)
        throw new AppError(
          'UPDATE_RUNTIME',
          checked.runtime?.error ?? '无法确认目标 Node 环境，请重新检查。',
          409,
        );
      if (!candidate)
        throw new AppError('UPDATE_CHECK_FAILED', checked.checkError ?? '未找到可用版本', 502);
      if (candidate.downgrade && !request.allowDowngrade)
        throw new AppError(
          'UPDATE_DOWNGRADE',
          '目标版本较旧，需要明确允许降级；仍将检查数据库兼容性。',
          409,
        );
      if (
        compareVersions(candidate.version, packageInfo.version) === 0 &&
        !runtimeChanged(target)
      ) {
        return this.configure({ ...this.settings, channel });
      }
      const confirmation = request.codexConfirmation;
      const codex = candidate.codex;
      const confirmedUnverified = Boolean(
        !automatic &&
        confirmation &&
        confirmation.target === candidate.version &&
        confirmation.version === codex.version,
      );
      if (confirmation && !confirmedUnverified)
        throw new AppError(
          'UPDATE_CODEX_CHANGED',
          '目标版本或 Codex 已变化，请重新检查并确认。',
          409,
        );
      try {
        requireCodexCompatibility(codex.manifest, codex.version, confirmedUnverified, 'restart');
      } catch (error) {
        throw new AppError('UPDATE_CODEX_INCOMPATIBLE', (error as Error).message, 409);
      }
      const run: UpdateRun = {
        id: request.clientOperationId,
        from: packageInfo.version,
        target: candidate.version,
        channel,
        sourceChannel: candidate.channel,
        commit: candidate.commit,
        codex: {
          version: codex.version!,
          manifest: codex.manifest!,
          confirmedUnverified,
          target: candidate.codexTarget,
        },
        automatic: automatic ? { revision: automaticRevision } : undefined,
        candidate,
        transactionStartedAt: automatic ? undefined : Date.now(),
        phase: automatic ? 'waiting' : 'installing',
        message: automatic ? '等待所有任务结束后重新检查更新' : '正在安装候选 npm 包',
        startedAt: Date.now(),
        updatedAt: Date.now(),
        runtime: { from: runningRuntime(), target: target },
      };
      this.logger.info('update.started', {
        ...logContext(),
        updateId: run.id,
        operationId: run.id,
        version: run.target,
      });
      const currentLaunch = await launchRuntime(this.context.location, runningRuntime().entry);
      if (currentLaunch.node !== process.execPath || currentLaunch.entry !== runningRuntime().entry)
        throw new AppError(
          'UPDATE_RUNTIME',
          '保存的启动来源与当前实例不一致，请核对实例后重试。',
          409,
        );
      const context = {
        ...this.context,
        source: currentLaunch,
        target: target,
        reuseTarget:
          runtimeChanged(target) &&
          target.root !== this.context.root.replace(/\/$/, '') &&
          target.version === run.target,
      };
      await saveJson(join(this.context.directory, 'context.json'), context);
      await saveJson(join(this.context.location.state, 'updates.json'), {
        directory: this.context.directory,
      });
      const worker = join(this.context.directory, 'worker.cjs');
      await copyFile(join(packageRoot, 'dist/update-worker.cjs'), worker);
      const log = await open(join(this.context.directory, 'update.log'), 'a', 0o600);
      try {
        if (automatic) this.planCheck = { id: run.id, result };
        await saveJson(join(this.context.directory, 'run.json'), run);
        await saveJson(
          join(this.context.directory, 'requests', `${request.clientOperationId}.json`),
          { target: run.target, channel: run.channel },
        );
        const child = spawn(process.execPath, [worker, this.context.directory], {
          detached: true,
          stdio: ['ignore', log.fd, log.fd],
          windowsHide: true,
        });
        await new Promise<void>((done, reject) => {
          child.once('spawn', done);
          child.once('error', reject);
        });
        child.unref();
      } catch (error) {
        this.logger.warn('update.launch_failed', { updateId: run.id, ...errorFields(error) });
        await saveJson(join(this.context.directory, 'run.json'), {
          ...run,
          phase: 'failed',
          message: String(error),
          updatedAt: Date.now(),
        });
        throw error;
      } finally {
        await log.close();
      }
      return this.status();
    } finally {
      await releaseLock();
    }
  }
  async repair() {
    if (!this.context) throw new Error('没有可恢复的受管安装');
    await this.loadDirectory();
    const directory = this.context.directory;
    let releaseLock: () => Promise<void>;
    try {
      releaseLock = await lockUpdateDirectory(directory);
    } catch {
      throw new Error('升级进程仍持有锁，请等待完成后再恢复');
    }
    try {
      const run = (await this.status()).run;
      if (!run) throw new Error('没有可恢复的升级记录');
      if (run.committed || run.phase === 'succeeded') return this.status();
      if (updateActive(run) && Date.now() - run.updatedAt < 30_000)
        throw new Error('升级刚开始，请等待至少 30 秒后再恢复失联进程');
      const log = await open(join(directory, 'update.log'), 'a', 0o600);
      try {
        const child = spawn(
          process.execPath,
          [join(directory, 'worker.cjs'), directory, '--repair'],
          {
            detached: true,
            stdio: ['ignore', log.fd, log.fd],
            windowsHide: true,
          },
        );
        await new Promise<void>((done, reject) => {
          child.once('spawn', done);
          child.once('error', reject);
        });
        child.unref();
      } finally {
        await log.close();
      }
      return this.status();
    } finally {
      await releaseLock();
    }
  }
  private async automatic() {
    if (!this.context || this.reason || this.checking) return;
    this.checking = (async () => {
      const before = await this.readRun();
      if (!updateCanCheck(before)) return this.snapshot(this.latestCheck, before);
      const revision = this.revision;
      const result = await this.check();
      if (
        !updateActive(before) &&
        revision === this.revision &&
        this.settings.automatic &&
        result.automaticTarget &&
        result.automaticTarget.requestedChannel === this.settings.channel &&
        !automaticRepeat(result.run, result.automaticTarget) &&
        !updateActive(result.run)
      )
        return this.start({ clientOperationId: crypto.randomUUID() }, result.automaticTarget);
      return result;
    })();
    try {
      await this.checking;
    } finally {
      this.checking = undefined;
    }
  }
  close() {
    this.network.abort();
    clearInterval(this.timer);
  }
}
