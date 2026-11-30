import { join } from 'node:path';
import { z } from 'zod';
import { createGithubQuery } from '../server/github-query.js';
import { AppError } from '../shared/errors.js';
import {
  githubQueryMethods,
  type GithubQueryProbe,
  type GithubQuerySettings,
} from '../shared/github-query.js';
import { readJson, saveJson } from './files.js';
import { createReleaseNotesLookup } from './release-notes.js';

const settingsSchema = z.object({ method: z.enum(githubQueryMethods) }).strict();

export function createGithubQuerySettings(dataDir: string, query = createGithubQuery()) {
  const path = join(dataDir, 'github-query.json');
  function scope(settings: GithubQuerySettings) {
    const releaseNotes = createReleaseNotesLookup(query, settings.method);
    return { settings, releaseNotes };
  }
  let current: Promise<ReturnType<typeof scope>> | undefined;
  function load() {
    return (current ??= readJson(path).then(
      (file) => scope(settingsSchema.safeParse(file).data ?? { method: 'direct' }),
      () => scope({ method: 'direct' }),
    ));
  }
  let writing = false;
  let probe: Promise<GithubQueryProbe> | undefined;
  return {
    async settings() {
      return (await load()).settings;
    },
    async configure(input: unknown) {
      const next = settingsSchema.parse(input);
      if (writing)
        throw new AppError('GITHUB_QUERY_BUSY', 'GitHub query settings are being saved', 409);
      writing = true;
      try {
        await saveJson(path, next);
        if ((await load()).settings.method !== next.method) {
          current = Promise.resolve(scope(next));
          probe = undefined;
        }
        return next;
      } catch {
        throw new AppError('GITHUB_QUERY_SAVE_FAILED', 'Could not save GitHub query settings', 500);
      } finally {
        writing = false;
      }
    },
    async probe(): Promise<GithubQueryProbe> {
      const { method } = (await load()).settings;
      if (method === 'direct') return { method };
      const request = (probe ??= query(method, { type: 'repository' }).then((result) =>
        result.state === 'ok'
          ? { method }
          : { method, reason: result.state === 'error' ? result.reason : 'cliAccessDenied' },
      ));
      try {
        return await request;
      } finally {
        if (probe === request) probe = undefined;
      }
    },
    async releaseNotes(version: string, refresh: boolean) {
      return (await load()).releaseNotes(version, refresh);
    },
  };
}
