import { afterEach, expect, it, vi } from 'vitest';
import { lookupAutomaticRelease, lookupRelease, npmTags } from '../../src/updates/registry.js';
import type { ReleaseChannel } from '../../src/shared/updates.js';

afterEach(() => vi.restoreAllMocks());

function registry(tags: Record<string, string | number | Error | object>) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const tag = String(url).split('/').at(-1)!;
    const value = tags[tag] ?? 404;
    if (value instanceof Error) throw value;
    if (typeof value === 'number') return new Response('', { status: value });
    return new Response(
      JSON.stringify(
        typeof value === 'string'
          ? { name: '@covro/covro', version: value, gitHead: `commit-${tag}` }
          : value,
      ),
    );
  });
}

it.each([
  ['stable', '0.2.0', 'stable', ['latest']],
  ['beta', '0.2.0', 'stable', ['latest', 'beta']],
  ['dev', '0.2.0', 'stable', ['latest', 'dev']],
] as const)('%s selects only its allowed sources', async (subscription, version, source, tags) => {
  const fetch = registry({ latest: '0.2.0', beta: '0.2.0-beta.1', dev: '0.1.1-dev.8' });
  expect(await lookupRelease(subscription)).toMatchObject({
    version,
    channel: source,
    gitHead: `commit-${npmTags[source]}`,
  });
  expect(fetch.mock.calls.map(([url]) => String(url).split('/').at(-1))).toEqual(tags);
});

it.each([
  ['beta', '0.3.0-beta.1', '0.3.0-beta.1', 'beta'],
  ['dev', '0.3.0-dev.1', '0.3.0-dev.1', 'dev'],
  ['dev', '0.2.0-dev.99', '0.2.0', 'stable'],
  ['beta', '0.2.0+build.beta', '0.2.0', 'stable'],
] as const)(
  '%s compares %s against stable using SemVer',
  async (subscription, prerelease, version, source) => {
    registry({
      latest: '0.2.0',
      [subscription]: prerelease,
      beta: subscription === 'beta' ? prerelease : '99.0.0-beta.1',
    });
    expect(await lookupRelease(subscription)).toMatchObject({ version, channel: source });
  },
);

for (const channel of ['beta', 'dev'] as const) {
  it.each(['latest', channel])(`${channel} tolerates missing %s`, async (missing) => {
    registry({ latest: '0.2.0', [channel]: `0.3.0-${channel}.1`, [missing]: 404 });
    const source: ReleaseChannel = missing === 'latest' ? channel : 'stable';
    expect((await lookupRelease(channel)).channel).toBe(source);
  });
  for (const failing of ['latest', channel]) {
    it.each([503, new Error('network unavailable'), { name: 'other-package', version: '9.0.0' }])(
      `${channel} rejects an incomplete check when ${failing} fails: %j`,
      async (failure) => {
        registry({ latest: '0.2.0', [channel]: `0.3.0-${channel}.1`, [failing]: failure });
        await expect(lookupRelease(channel)).rejects.toThrow();
      },
    );
  }
}

it('reports an unpublished channel when every allowed tag is missing', async () => {
  registry({});
  await expect(lookupRelease('dev')).rejects.toThrow('latest、dev');
});

it('propagates cancellation rather than selecting a partial result', async () => {
  const controller = new AbortController();
  const error = new Error('cancelled');
  controller.abort(error);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
    options?.signal?.throwIfAborted();
    throw new Error('Expected an aborted signal');
  });
  await expect(lookupRelease('beta', controller.signal)).rejects.toThrow('cancelled');
});

const codex = '0.177.1';
const release = (version: string, cli = codex) => ({
  name: '@covro/covro',
  version,
  gitHead: 'a'.repeat(40),
  covroCodex: { recommended: cli, verified: [cli], unsupported: [] },
});
const dev = (n: number) => `0.20.1-dev.${n}`;
const latest = release('0.20.0');
const head = release(dev(12), '0.177.3');
const restart = { installed: dev(1), codex };
const metadataKey = encodeURIComponent(latest.name);
function history(...entries: ReturnType<typeof release>[]) {
  return {
    name: latest.name,
    'dist-tags': { latest: latest.version, dev: head.version },
    versions: Object.fromEntries([latest, head, ...entries].map((entry) => [entry.version, entry])),
  };
}

it('scans bounded npm history in SemVer order and bypasses it when the tag is verified', async () => {
  const metadata = history(
    release(dev(10)),
    release(dev(2)),
    release(dev(11), '0.177.2'),
    release(dev(13)),
    release('0.20.1-beta.8'),
    release('0.20.1'),
    release('0.20.1-dev.11.alpha'),
  );
  const fetch = registry({ latest, dev: head, [metadataKey]: metadata });
  const tags = await lookupRelease('dev');
  expect((await lookupAutomaticRelease(tags, restart))?.version).toBe(dev(10));
  expect(await lookupAutomaticRelease(tags, { ...restart, installed: dev(10) })).toBeUndefined();
  fetch.mockClear();
  expect((await lookupAutomaticRelease(tags, { ...restart, codex: '0.177.3' }))?.version).toBe(
    dev(12),
  );
  expect(
    await lookupAutomaticRelease(tags, { ...restart, installed: dev(12) + '+same' }),
  ).toBeUndefined();
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['stable', 'dev', 'beta'] as const)(
  'allows stable history for %s and ignores unrequested and unpublished prereleases',
  async (channel) => {
    const stable = release('0.23.0', '0.177.4');
    const middle = release('0.21.0');
    const metadata = history(stable, middle, release('0.22.0-dev.1'), release('0.22.0-beta.1'));
    metadata['dist-tags'].latest = stable.version;
    registry({ latest: stable, [metadataKey]: metadata });
    const tags = await lookupRelease(channel);
    expect(await lookupAutomaticRelease(tags, restart)).toMatchObject({
      version: middle.version,
      channel: 'stable',
    });
  },
);

it.each([
  { name: 'another-package' },
  { version: dev(7) },
  { gitHead: undefined },
  { gitHead: 'bad' },
  { covroCommit: 'b'.repeat(40) },
  { covroChannel: 'beta' },
  { covroCodex: undefined },
  { covroCodex: { recommended: codex, verified: [codex] } },
  {
    covroCodex: {
      recommended: '0.177.3',
      verified: ['0.177.3'],
      unsupported: [{ version: codex, reason: 'test' }],
    },
  },
])(
  'does not reuse a historical candidate with invalid or ineligible metadata %j',
  async (patch) => {
    const metadata = history(release(dev(2)));
    Object.assign(metadata.versions[dev(2)]!, patch);
    registry({ latest, dev: head, [metadataKey]: metadata });
    expect(await lookupAutomaticRelease(await lookupRelease('dev'), restart)).toBeUndefined();
  },
);

it.each(['network', 'missing', 'moved', 'replaced', 'wrong-tag'] as const)(
  'rejects an incomplete or inconsistent publication history (%s)',
  async (mode) => {
    const metadata = history(release(dev(2)));
    const tagged = mode === 'wrong-tag' ? release('0.21.0-beta.1', '0.177.2') : head;
    if (mode === 'missing') delete metadata.versions[head.version];
    if (mode === 'moved') metadata['dist-tags'].dev = dev(2);
    if (mode === 'replaced') metadata.versions[head.version] = { ...head, gitHead: 'f'.repeat(40) };
    if (mode === 'wrong-tag') {
      metadata['dist-tags'].dev = tagged.version;
      metadata.versions[tagged.version] = tagged;
    }
    registry({ latest, dev: tagged, [metadataKey]: mode === 'network' ? 503 : metadata });
    await expect(lookupAutomaticRelease(await lookupRelease('dev'), restart)).rejects.toThrow();
  },
);

it('requires matching publication and restart identity for a preinstalled intermediate release and never downgrades it', async () => {
  const intermediate = release(dev(2));
  registry({ latest, dev: head, [metadataKey]: history(intermediate) });
  const tags = await lookupRelease('dev');
  const local = {
    version: dev(2),
    codex,
    covroCommit: intermediate.gitHead,
    covroCodex: intermediate.covroCodex,
  };
  expect(await lookupAutomaticRelease(tags, { ...restart, codex: '0.177.2', local })).toMatchObject(
    { version: dev(2) },
  );
  for (const patch of [
    { version: dev(3) },
    { covroCommit: 'f'.repeat(40) },
    { covroChannel: 'beta' },
    { codex: undefined },
    { codex: '0.177.2' },
    { covroCodex: undefined },
  ]) {
    expect(
      await lookupAutomaticRelease(tags, { ...restart, local: { ...local, ...patch } }),
    ).toBeUndefined();
  }
});
