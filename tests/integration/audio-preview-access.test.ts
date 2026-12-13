import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import { harness, operationId } from './domain-helpers.js';

it('checks the current preview policy on each audio range without exposing another session workspace', async () => {
  const { service, codex, project, directory, close } = harness(undefined, {
    withUnassigned: true,
  });
  try {
    const config = parseConfig(
      { projects: [{ id: 'project', name: 'Test', path: project }] },
      join(directory, 'config.json'),
    );
    const app = createApp({ config, service, staticDir: directory });
    const unassigned = async () => {
      const op = await service.createThread(null, { clientOperationId: operationId() });
      return (op.result as { threadId: string }).threadId;
    };
    const thread = await unassigned();
    const other = await codex.readThreadMetadata(await unassigned());
    // Unassigned sessions do not implicitly share the host temp directory.
    const track = join(project, 'recording.mp3');
    const privateTrack = join(other.cwd, 'recording.mp3');
    writeFileSync(track, '12345678');
    writeFileSync(privateTrack, 'private');
    const origin = 'http://127.0.0.1:8787';
    const request = (path: string) =>
      app.request(`${origin}/api/threads/${thread}/audio?${new URLSearchParams({ path })}`, {
        headers: { Range: 'bytes=2-4' },
      });
    const settings = origin + '/api/settings/preview-access';
    const save = async (mode: 'standard' | 'custom' | 'full') => {
      const { revision } = await (await app.request(settings)).json();
      const update = await app.request(settings, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          revision,
          mode,
          directories: [project],
          confirmFullAccess: mode === 'full',
        }),
      });
      expect(update.status).toBe(200);
    };
    expect((await request(track)).status).toBe(403);
    for (const mode of ['custom', 'full'] as const) {
      await save(mode);
      const allowed = await request(track);
      expect(allowed.status).toBe(206);
      expect(await allowed.text()).toBe('345');
      expect((await request(privateTrack)).status).toBe(403);
      await save('standard');
      expect((await request(track)).status).toBe(403);
    }
  } finally {
    close();
  }
});
