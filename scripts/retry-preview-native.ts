import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const workflow = 'preview-native.yml';
const capacityError =
  'The job was not acquired by Runner of type hosted even after multiple attempts';
const maxAttempts = 6;

interface Run {
  id: number;
  path: string;
  status: string;
  conclusion: string;
  event: string;
  run_attempt: number;
  head_repository: { full_name: string } | null;
  head_branch: string;
  head_sha: string;
}

interface Job {
  id: number;
  run_id: number;
  run_attempt: number;
  name: string;
  status: string;
  conclusion: string;
  runner_id: number;
  runner_name: string | null;
  steps: unknown[];
  check_run_url: string;
}

interface Pull {
  head: { repo: { full_name: string }; sha: string; ref: string };
}

interface Annotation {
  annotation_level: string;
  message: string;
}

type Request = (path: string, method?: 'POST') => Promise<unknown>;

function eligible(run: Run, repo: string) {
  return (
    Number.isSafeInteger(run.id) &&
    run.id > 0 &&
    Number.isInteger(run.run_attempt) &&
    run.run_attempt >= 1 &&
    run.run_attempt < maxAttempts &&
    run.head_repository?.full_name === repo &&
    run.path === '.github/workflows/' + workflow &&
    (run.event === 'pull_request' || (run.event === 'push' && run.head_branch === 'main')) &&
    run.status === 'completed' &&
    run.conclusion === 'failure'
  );
}

async function stillCurrent(run: Run, repo: string, request: Request) {
  if (run.event === 'pull_request') {
    const head = encodeURIComponent(repo.split('/')[0] + ':' + run.head_branch);
    const pulls = (await request('/pulls?state=open&head=' + head)) as Pull[];
    if (
      pulls.length !== 1 ||
      pulls[0]?.head.repo.full_name !== repo ||
      pulls[0].head.ref !== run.head_branch ||
      pulls[0].head.sha !== run.head_sha
    )
      return false;
  } else {
    const main = (await request('/git/ref/heads/main')) as { object: { sha: string } };
    if (main.object.sha !== run.head_sha) return false;
  }

  // Ignore a superseded run or a delayed completion after a manual rerun.
  const query = new URLSearchParams({ event: run.event, branch: run.head_branch, per_page: '1' });
  const {
    workflow_runs: [latest],
  } = (await request('/actions/workflows/' + workflow + '/runs?' + query)) as {
    workflow_runs: Run[];
  };
  return (
    latest?.id === run.id &&
    latest.run_attempt === run.run_attempt &&
    latest.head_sha === run.head_sha &&
    latest.head_branch === run.head_branch &&
    latest.event === run.event &&
    eligible(latest, repo)
  );
}

export async function retryNative(run: Run, repo: string, request: Request) {
  if (!eligible(run, repo)) return 'Ineligible run or attempt limit reached';

  // Include successful jobs retained from earlier attempts. Never retry a mixed failure.
  const { jobs, total_count } = (await request(
    '/actions/runs/' + run.id + '/jobs?filter=latest&per_page=100',
  )) as {
    jobs: Job[];
    total_count: number;
  };
  const failed = jobs.filter((job) => job.conclusion !== 'success');
  const job = failed[0];
  if (
    jobs.length !== total_count ||
    failed.length !== 1 ||
    !job ||
    !Number.isSafeInteger(job.id) ||
    job.id < 1 ||
    job.run_id !== run.id ||
    job.run_attempt !== run.run_attempt ||
    job.status !== 'completed' ||
    job.conclusion !== 'cancelled' ||
    !/^ownership \((ubuntu-latest|macos-latest|windows-2022|windows-2025)\)$/.test(job.name) ||
    job.runner_id !== 0 ||
    (job.runner_name !== '' && job.runner_name !== null) ||
    !Array.isArray(job.steps) ||
    job.steps.length ||
    job.check_run_url !== 'https://api.github.com/repos/' + repo + '/check-runs/' + job.id
  )
    return 'No isolated runner assignment failure';

  // Use only a verified numeric ID. Never follow a URL supplied by the triggering job.
  const annotations = (await request(
    '/check-runs/' + job.id + '/annotations?per_page=100',
  )) as Annotation[];
  const failures = annotations.filter((note) => note.annotation_level === 'failure');
  if (
    annotations.length >= 100 ||
    failures.length !== 1 ||
    failures[0]?.message.trim() !== capacityError
  )
    return 'Missing or ambiguous hosted runner annotation';

  if (!(await stillCurrent(run, repo, request))) return 'Closed or superseded run';
  await request('/actions/jobs/' + job.id + '/rerun', 'POST');
  return 'Requested a retry for job ' + job.id + ' after attempt ' + run.run_attempt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { GITHUB_EVENT_NAME, GITHUB_EVENT_PATH, GITHUB_REPOSITORY, GH_TOKEN } = process.env;
  if (GITHUB_EVENT_NAME !== 'workflow_run' || !GITHUB_EVENT_PATH || !GITHUB_REPOSITORY || !GH_TOKEN)
    throw new Error('Expected a workflow_run event and repository token');
  const { workflow_run } = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8'));
  const result = await retryNative(workflow_run, GITHUB_REPOSITORY, async (path, method) => {
    const response = await fetch('https://api.github.com/repos/' + GITHUB_REPOSITORY + path, {
      method: method ?? 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + GH_TOKEN, Accept: 'application/vnd.github+json' },
    });
    if (response.status !== (method ? 201 : 200))
      throw new Error('GitHub API returned ' + response.status);
    if (!method) return response.json();
  });
  console.log(result);
}
