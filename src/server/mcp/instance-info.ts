import { z } from 'zod';
import type { packageInfo } from '../../cli/paths.js';
import type { CodexDiagnostics } from '../../codex/types.js';
import { errorFields } from '../../logging/fields.js';
import type { Logger } from '../../logging/logger.js';
import { assessCodexCompatibility } from '../../shared/codex-compatibility.js';
import { releaseChannels, type UpdateController } from '../../shared/updates.js';
import { validVersion } from '../../shared/versions.js';
import { toolResult } from './tools.js';

export interface InstanceInfoSource {
  build: Pick<typeof packageInfo, 'version' | 'covroCommit' | 'covroChannel' | 'covroCodex'>;
  updates: Pick<UpdateController, 'subscribedChannel'>;
  diagnostics: () => Pick<CodexDiagnostics, 'ready' | 'codexVersion'> | undefined;
}

const version = z.string().max(128).refine(validVersion).nullable();
const commit = z
  .string()
  .regex(/^[0-9a-f]{40}$/)
  .nullable();
const channel = z.enum(releaseChannels).nullable();
const readiness = z.boolean().nullable();

export const instanceInfoInput = z.strictObject({});
export const instanceInfoOutput = z.strictObject({
  covro: z.strictObject({
    version,
    commit,
    package_channel: channel,
    subscription_channel: channel,
  }),
  codex: z.strictObject({
    version,
    ready: readiness,
    compatibility: z.enum(['verified', 'unverified', 'unsupported', 'unknown']),
    recommended_version: version,
  }),
});

export function getInstanceInfo(source: InstanceInfoSource, logger: Logger) {
  const { build, updates } = source;
  let current;
  try {
    current = source.diagnostics();
  } catch (error) {
    logger.warn('mcp.instance_diagnostics_failed', errorFields(error));
  }
  // During disconnects and startup the adapter can still hold the previous CLI version.
  const ready = readiness.safeParse(current?.ready).data ?? null;
  const cli = ready ? (version.safeParse(current?.codexVersion).data ?? null) : null;
  const compatibility = assessCodexCompatibility(build.covroCodex, cli);
  return toolResult({
    covro: {
      version: version.safeParse(build.version).data ?? null,
      commit: commit.safeParse(build.covroCommit).data ?? null,
      package_channel: channel.safeParse(build.covroChannel).data ?? null,
      subscription_channel: channel.safeParse(updates.subscribedChannel).data ?? null,
    },
    codex: {
      version: cli,
      ready,
      compatibility: compatibility.status,
      recommended_version: compatibility.manifest?.recommended ?? null,
    },
  } satisfies z.infer<typeof instanceInfoOutput>);
}
