import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const linux = ['ubuntu-latest'];
const edge = [...linux, 'windows-2022', 'windows-2025'];
const all = [...edge, 'macos-latest'];

interface Stack {
  position: number;
  size: number;
}

interface Pull {
  head: { sha: string };
  base: { sha: string; ref: string };
  draft?: boolean;
  stack?: Stack | null;
}

interface Event {
  number: number;
  pull_request: Pull;
  repository: { default_branch: string };
}

// Keep the owner inspector and all of its local runtime dependencies on real Macs.
// Windows additionally runs the gateway, Edge, Vite, transport and UI fixtures.
function native(path: string) {
  return (
    /^(bin|src\/logging|src\/server\/preview|scripts\/preview-probes)\//.test(path) ||
    /^src\/server\/(projects|db\/schema)\.ts$/.test(path) ||
    /^src\/shared\/(dev-preview|errors|validation|attachments|images|thread-name|session-loop)\.ts$/.test(
      path,
    ) ||
    /^scripts\/(verify-preview-native|plan-preview-native|retry-preview-native)\.ts$/.test(path) ||
    /^tests\/integration\/preview-(native|darwin|discovery)/.test(path) ||
    /^\.github\/workflows\/.*preview-native/.test(path) ||
    /^(package\.json|pnpm-.*\.yaml|\.npmrc|\.nvmrc|tsconfig.*\.json)$/.test(path)
  );
}

function windows(path: string) {
  return (
    /^src\/(server|codex|shared|cli)\//.test(path) ||
    /^src\/web\/(App\.tsx|main\.tsx|styles\.css|lib\/api\.ts|.*dev-?preview|i18n\/.*preview)/i.test(
      path,
    ) ||
    /^(scripts\/(verify-preview|test-server|build-server)|tests\/(integration\/preview-|fixtures\/)|vite(st)?\.config|index\.html)/.test(
      path,
    )
  );
}

export function previewPlan(event: Event, current: Pull, files: string[]) {
  const { head, base, stack } = current;
  const original = event.pull_request.stack;
  if (
    head.sha !== event.pull_request.head.sha ||
    base.sha !== event.pull_request.base.sha ||
    !files.length
  )
    return { os: all, reason: 'unconfirmed diff' };
  if (stack) {
    const { position, size } = stack;
    if (!Number.isInteger(position) || !Number.isInteger(size) || position < 1 || position > size)
      return { os: all, reason: 'unconfirmed stack' };
    if (position === size || (original && original.position === original.size))
      return { os: all, reason: 'stack top' };
  } else if (original || (!current.draft && base.ref !== event.repository.default_branch)) {
    // Drafts can be linked after opening. Re-evaluate on ready_for_review.
    return { os: all, reason: 'unconfirmed stack' };
  }
  if (files.some(native)) return { os: all, reason: 'native ownership' };
  if (files.some(windows)) return { os: edge, reason: 'Windows preview' };
  return { os: linux, reason: 'Linux smoke test' };
}

function plan() {
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request')
    return { os: all, reason: 'push or manual run' };
  try {
    const event: Event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH!, 'utf8'));
    const current: Pull = JSON.parse(
      execFileSync(
        'gh',
        ['api', 'repos/' + process.env.GITHUB_REPOSITORY + '/pulls/' + event.number],
        {
          encoding: 'utf8',
          timeout: 15000,
        },
      ),
    );
    const parents = execFileSync('git', ['show', '-s', '--format=%P', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    if (parents !== current.base.sha + ' ' + current.head.sha)
      return { os: all, reason: 'unconfirmed merge parents' };
    // The checked-out test merge has both parents at depth 2. Do not truncate
    // large diffs or lose the original name when a native file is renamed.
    const files = execFileSync(
      'git',
      ['diff', '--name-only', '--no-renames', '-z', 'HEAD^1', 'HEAD'],
      { encoding: 'utf8' },
    )
      .split('\0')
      .filter(Boolean);
    return previewPlan(event, current, files);
  } catch {
    return { os: all, reason: 'unable to verify pull request' };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { os, reason } = plan();
  console.log('Native preview checks (%s) %s', reason, os.join(', '));
  appendFileSync(process.env.GITHUB_OUTPUT!, 'os=' + JSON.stringify(os) + '\n');
}
