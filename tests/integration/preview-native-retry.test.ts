import { expect, it } from 'vitest';
import { retryNative } from '../../scripts/retry-preview-native.js';

const repo = 'owner/repo';
const run = {
  id: 123,
  path: '.github/workflows/preview-native.yml',
  status: 'completed',
  conclusion: 'failure',
  event: 'pull_request',
  run_attempt: 3,
  head_repository: { full_name: repo },
  head_branch: 'fix/branch&event=push',
  head_sha: 'a'.repeat(40),
};
const head = { repo: run.head_repository, sha: run.head_sha, ref: run.head_branch };
const job = {
  id: 456,
  run_id: run.id,
  run_attempt: run.run_attempt,
  name: 'ownership (macos-latest)',
  status: 'completed',
  conclusion: 'cancelled',
  runner_id: 0,
  runner_name: '',
  steps: [],
  check_run_url: 'https://api.github.com/repos/owner/repo/check-runs/456',
};
const failure = {
  annotation_level: 'failure',
  message: 'The job was not acquired by Runner of type hosted even after multiple attempts',
};
const notice = { annotation_level: 'notice', message: 'macOS capacity constraints' };
const post = '/actions/jobs/456/rerun';

function fixture(
  changes: {
    event?: Partial<typeof run>;
    current?: Partial<typeof run>;
    pulls?: unknown[];
    main?: string;
    job?: object;
    others?: object[];
    total?: number;
    annotations?: object[];
    failAt?: string;
  } = {},
) {
  const event = { ...run, ...changes.event };
  const jobs = [{ ...job, ...changes.job }, ...(changes.others ?? [{ conclusion: 'success' }])];
  const reads: string[] = [];
  const writes: string[] = [];
  const execute = () =>
    retryNative(event, repo, async (path, method) => {
      (method ? writes : reads).push(path);
      if (path.startsWith(changes.failAt ?? 'never')) throw new Error('network');
      if (method) {
        expect(method).toBe('POST');
        return;
      }
      if (path === '/actions/runs/123/jobs?filter=latest&per_page=100')
        return { jobs, total_count: changes.total ?? jobs.length };
      if (path === '/check-runs/456/annotations?per_page=100')
        return changes.annotations ?? [failure, notice];
      if (path === '/pulls?state=open&head=owner%3Afix%2Fbranch%26event%3Dpush')
        return changes.pulls ?? [{ head }];
      if (path === '/git/ref/heads/main') return { object: { sha: changes.main ?? head.sha } };
      if (
        path ===
        '/actions/workflows/preview-native.yml/runs?event=' +
          event.event +
          '&branch=' +
          encodeURIComponent(event.head_branch) +
          '&per_page=1'
      )
        return { workflow_runs: [{ ...event, ...changes.current }] };
      throw new Error('Unexpected request ' + path);
    });
  return { execute, reads, writes };
}

it.each(['macos-latest', 'ubuntu-latest', 'windows-2022', 'windows-2025'])(
  'retries only the unassigned %s job, including after an earlier retry',
  async (os) => {
    const { execute, writes } = fixture({ job: { name: 'ownership (' + os + ')' } });
    await execute();
    expect(writes).toEqual([post]);
  },
);

it.each([
  { conclusion: 'cancelled' },
  { status: 'in_progress' },
  { conclusion: 'success' },
  { event: 'workflow_dispatch' },
  { event: 'push' },
  { head_repository: { full_name: 'fork/repo' } },
  { path: '.github/workflows/checks.yml' },
  { run_attempt: 6 },
  { run_attempt: 0 },
])('ignores an ineligible event %j before making requests', async (event) => {
  const { execute, reads, writes } = fixture({ event });
  await execute();
  expect([...reads, ...writes]).toEqual([]);
});

it.each([
  { job: { conclusion: 'failure' } },
  { job: { runner_id: 7 } },
  { job: { runner_name: 'host' } },
  { job: { steps: [{}] } },
  { job: { steps: undefined } },
  { job: { run_id: 1 } },
  { job: { run_attempt: 2 } },
  { job: { name: 'quality' } },
  { job: { check_run_url: 'https://example.com/check-runs/456' } },
  { others: [{ conclusion: 'failure' }] },
  { others: [job] },
  { total: 3 },
  { annotations: [] },
  { annotations: [notice] },
  { annotations: [failure, failure] },
  { annotations: [{ ...failure, message: 'Manual cancellation' }] },
  { annotations: [{ ...failure, message: 'error: ' + failure.message }] },
  { pulls: [] },
  { pulls: [{ head }, { head }] },
  { pulls: [{ head: { ...head, sha: 'new' } }] },
  { current: { id: 124 } },
  { current: { run_attempt: 4 } },
  { current: { status: 'in_progress' } },
  { current: { head_sha: 'new' } },
  { current: { conclusion: 'cancelled' } },
])('leaves ambiguous, mixed and outdated results alone %j', async (changes) => {
  const { execute, writes } = fixture(changes);
  await execute();
  expect(writes).toEqual([]);
});

it('checks the live main ref on pushes', async () => {
  const event = { event: 'push', head_branch: 'main' };
  const latest = fixture({ event });
  await latest.execute();
  expect(latest.writes).toEqual([post]);
  const stale = fixture({ event, main: 'new' });
  await stale.execute();
  expect(stale.writes).toEqual([]);
});

it('never repeats a write after an ambiguous response or a failed lookup', async () => {
  const before = fixture({ failAt: '/check-runs/' });
  await expect(before.execute()).rejects.toThrow('network');
  expect(before.writes).toEqual([]);
  const after = fixture({ failAt: post });
  await expect(after.execute()).rejects.toThrow('network');
  expect(after.writes).toEqual([post]);
});
