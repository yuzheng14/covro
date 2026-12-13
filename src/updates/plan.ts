import type { UpdateRun, UpdateStatus } from '../shared/updates.js';
import { requireCodexCompatibility } from '../shared/codex-compatibility.js';
import { compareVersions, releaseChannel } from './registry.js';

export interface AutomaticPlanEffects {
  status(fresh: boolean): Promise<UpdateStatus>;
  readiness(): Promise<{ ready: boolean; reason?: string }>;
  save(run: UpdateRun): Promise<void>;
  freeze(checkedAt: number): Promise<{ ready: boolean; run?: UpdateRun }>;
  pause(): Promise<void>;
}

type Candidate = NonNullable<UpdateStatus['automaticTarget']>;

// A moving plan can adopt a new release, never a different identity for the same release.
export function assertSameRelease(previous: Candidate, next: Candidate) {
  if (
    previous.version === next.version &&
    (previous.commit !== next.commit ||
      previous.channel !== next.channel ||
      JSON.stringify(previous.codex.manifest) !== JSON.stringify(next.codex.manifest))
  )
    throw new Error('同一版本的来源或兼容声明发生变化，拒绝自动升级');
}

export function automaticCandidate(status: UpdateStatus, run: UpdateRun) {
  const error = status.checkError ?? status.runtime?.error ?? status.automaticError;
  if (error) throw new Error(error);
  const candidate = status.automaticTarget;
  if (!candidate) throw new Error(status.available?.codex.reason ?? '没有符合条件的自动升级版本');
  if (
    !status.supported ||
    !status.checkedAt ||
    !status.runtime?.target ||
    !run.runtime ||
    status.version !== run.from ||
    !status.settings.automatic ||
    status.settings.channel !== run.channel ||
    candidate.requestedChannel !== run.channel ||
    (candidate.channel !== 'stable' && candidate.channel !== run.channel) ||
    releaseChannel(candidate.version) !== candidate.channel ||
    !candidate.commit ||
    !/^[0-9a-f]{40}$/.test(candidate.commit) ||
    candidate.codex.status !== 'verified' ||
    candidate.codexError ||
    !candidate.codexTarget ||
    candidate.codexTarget.identity.version !== candidate.codex.version ||
    candidate.downgrade ||
    compareVersions(candidate.version, run.from) <= 0
  )
    throw new Error('自动升级目标或兼容性无法确认，请重新检查更新');
  if (run.candidate) assertSameRelease(run.candidate, candidate);
  const codex = requireCodexCompatibility(
    candidate.codex.manifest,
    candidate.codex.version,
    false,
    'restart',
  );
  return {
    target: candidate.version,
    commit: candidate.commit,
    sourceChannel: candidate.channel,
    candidate,
    codex: {
      version: candidate.codexTarget.identity.version,
      manifest: codex.manifest!,
      confirmedUnverified: false,
      target: candidate.codexTarget,
    },
    runtime: { from: run.runtime.from, target: status.runtime.target },
  };
}

/** The worker owns the mutable plan; the daemon serializes its final freeze with user changes. */
export async function waitForAutomaticPlan(run: UpdateRun, effects: AutomaticPlanEffects) {
  const refresh = async (fresh: boolean) => {
    const status = await effects.status(fresh);
    // Retain the last verified plan for diagnostics. Attribute a pause to the CLI
    // that actually caused it, without attaching the channel head to that plan.
    const restart = status.available?.codex;
    if (
      !status.automaticTarget &&
      !status.checkError &&
      !status.automaticError &&
      !status.runtime?.error &&
      run.automatic &&
      restart?.version &&
      (restart.status === 'unverified' || restart.status === 'unsupported') &&
      restart.version !== run.codex?.version
    ) {
      run = {
        ...run,
        automatic: { ...run.automatic, pausedCodexVersion: restart.version },
        updatedAt: Date.now(),
      };
      await effects.save(run);
    }
    run = { ...run, ...automaticCandidate(status, run), updatedAt: Date.now() };
    await effects.save(run);
    return status;
  };
  for (;;) {
    await refresh(false);
    const idle = await effects.readiness();
    if (idle.ready) {
      // This includes runtime and Codex checks. Tasks can become busy again during the probes.
      const checked = await refresh(true);
      const frozen = await effects.freeze(checked.checkedAt!);
      if (frozen.ready && frozen.run) return frozen.run;
    } else {
      run = { ...run, message: idle.reason ?? '等待所有任务结束', updatedAt: Date.now() };
      await effects.save(run);
    }
    await effects.pause();
  }
}

/** A failed control response may still have durably frozen the transaction. */
export async function confirmAutomaticFreeze(
  id: string,
  freeze: () => Promise<{ ready: boolean; run?: UpdateRun }>,
  readRun: () => Promise<UpdateRun | undefined>,
) {
  try {
    return await freeze();
  } catch (error) {
    const durable = await readRun();
    if (durable?.id === id && durable.transactionStartedAt) return { ready: true, run: durable };
    throw error;
  }
}
