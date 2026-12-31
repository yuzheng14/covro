import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  assertNoClosingIssues,
  changelogPath,
  githubApi,
  isReleasePullRequest,
  manifestPath,
  planReleaseReferences,
  readReleaseChangelog,
  releaseBranch,
  releaseVersion,
  type ReleasePullRequest,
} from './release-pr-references.ts';

function verifyOnlyReleaseFiles(repository: string, head: string, version: string): void {
  for (const [path, versionKey] of [
    ['package.json', 'version'],
    [manifestPath, '.'],
  ] as const) {
    const remote = githubApi<{ content: string; encoding: string; type: string }>(
      'repos/' + repository + '/contents/' + path + '?ref=' + head,
    );
    if (remote.type !== 'file' || remote.encoding !== 'base64') {
      throw new Error('Unexpected generated file type: ' + path);
    }
    const original = JSON.parse(readFileSync(path, 'utf8'));
    const actual = JSON.parse(Buffer.from(remote.content, 'base64').toString('utf8'));
    if (!isDeepStrictEqual(actual, { ...original, [versionKey]: version })) {
      throw new Error('Unexpected changes in ' + path + '.');
    }
  }
}

function run(): void {
  const { GITHUB_REPOSITORY: repository, GITHUB_OUTPUT: output, VERIFIED_SHA: base } = process.env;
  const mode = process.argv[2];
  if (
    !repository ||
    !/^[\w.-]+\/[\w.-]+$/.test(repository) ||
    !base ||
    !/^[a-f0-9]{40}$/.test(base) ||
    !output ||
    (mode !== 'plan' && mode !== 'refresh')
  ) {
    throw new Error('Expected plan or refresh from a verified main workflow.');
  }
  if (execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() !== base) {
    throw new Error('The checked-out scripts do not match verified main.');
  }

  const endpoint = 'repos/' + repository;
  const owner = repository.split('/')[0];
  const filters = new URLSearchParams({
    state: 'open',
    base: 'main',
    head: owner + ':' + releaseBranch,
  });
  const candidates = githubApi<ReleasePullRequest[]>(endpoint + '/pulls?' + filters);
  if (!Array.isArray(candidates) || candidates.length > 1) {
    throw new Error('Expected at most one open Covro Release PR.');
  }

  const emitted: unknown = JSON.parse(process.env.RELEASE_PRS || '[]');
  const pr = candidates[0];
  if (
    !Array.isArray(emitted) ||
    emitted.length > 1 ||
    emitted.some(
      (candidate) =>
        !Number.isSafeInteger(candidate?.number) ||
        candidate.number <= 0 ||
        candidate.number !== pr?.number,
    )
  ) {
    throw new Error('Release Please returned an unexpected PR.');
  }
  if (!pr) return;
  if (
    !Number.isSafeInteger(pr.number) ||
    pr.number <= 0 ||
    !isReleasePullRequest(repository, pr) ||
    !pr.labels.some((label) => label.name === 'autorelease: pending') ||
    pr.state !== 'open' ||
    typeof pr.body !== 'string' ||
    !/^[a-f0-9]{40}$/.test(pr.head.sha)
  ) {
    throw new Error('Expected an open same-repository Release Please PR with the pending label.');
  }
  const version = releaseVersion(pr.title);

  const comparison = githubApi<{
    status: string;
    merge_base_commit: { sha: string };
    files?: { filename: string; status: string }[];
  }>(endpoint + '/compare/' + base + '...' + pr.head.sha);
  if (comparison.status !== 'ahead' || comparison.merge_base_commit.sha !== base) {
    if (mode === 'plan') return; // An older Release PR needs its normal refresh.
    throw new Error('The Release PR is not based on the verified main commit.');
  }
  // Dispatch only branches composed from verified main and generated data files.
  const allowedPaths = [changelogPath, 'package.json', manifestPath];
  const files = comparison.files ?? [];
  if (
    !files.some((file) => file.filename === changelogPath) ||
    files.some((file) => file.status !== 'modified' || !allowedPaths.includes(file.filename))
  ) {
    throw new Error('The Release PR contains changes outside the generated files.');
  }
  verifyOnlyReleaseFiles(repository, pr.head.sha, version);

  const previousChangelog = readFileSync(changelogPath, 'utf8');
  const changelog = readReleaseChangelog(repository, pr.head.sha);
  const safe = planReleaseReferences(repository, version, pr.body, changelog, previousChangelog);
  if (mode === 'plan') {
    if (safe.body === pr.body && safe.changelog === changelog) {
      assertNoClosingIssues(repository, pr);
      appendFileSync(output, 'up_to_date=true\n');
    }
    return;
  }

  let head = pr.head.sha;
  if (safe.changelog !== changelog) {
    const result = githubApi<{ data: { createCommitOnBranch: { commit: { oid: string } } } }>(
      'graphql',
      {
        query:
          'mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}',
        variables: {
          input: {
            branch: { repositoryNameWithOwner: repository, branchName: releaseBranch },
            expectedHeadOid: head,
            message: { headline: 'chore(release): neutralize generated issue references' },
            fileChanges: {
              additions: [
                { path: changelogPath, contents: Buffer.from(safe.changelog).toString('base64') },
              ],
            },
          },
        },
      },
    );
    head = result.data.createCommitOnBranch.commit.oid;
  }

  const prEndpoint = endpoint + '/pulls/' + pr.number;
  const current = githubApi<ReleasePullRequest>(prEndpoint);
  if (
    !isReleasePullRequest(repository, current) ||
    current.state !== 'open' ||
    current.head.sha !== head ||
    current.body !== pr.body ||
    current.title !== pr.title
  ) {
    throw new Error('The Release PR changed during refresh. Retry on its current head.');
  }
  if (safe.body !== pr.body)
    githubApi<ReleasePullRequest>(prEndpoint, { body: safe.body }, 'PATCH');

  const final = githubApi<ReleasePullRequest>(prEndpoint);
  if (
    !isReleasePullRequest(repository, final) ||
    final.head.sha !== head ||
    final.body !== safe.body ||
    final.title !== pr.title ||
    readReleaseChangelog(repository, head) !== safe.changelog
  ) {
    throw new Error('The normalized Release PR could not be verified.');
  }
  assertNoClosingIssues(repository, final);

  // GITHUB_TOKEN changes can suppress implicit pull_request events.
  execFileSync(
    'gh',
    [
      'workflow',
      'run',
      'checks.yml',
      '--repo',
      repository,
      '--ref',
      releaseBranch,
      '-f',
      'release_head=' + head,
    ],
    { stdio: 'inherit' },
  );
  execFileSync(
    'gh',
    [
      'workflow',
      'run',
      'pr-title.yml',
      '--repo',
      repository,
      '--ref',
      releaseBranch,
      '-f',
      'pr_number=' + pr.number,
      '-f',
      'release_head=' + head,
    ],
    { stdio: 'inherit' },
  );
}

try {
  run();
} catch (error) {
  const message = (error instanceof Error ? error.message : String(error))
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
  console.error('::error title=Release PR validation failed::' + message);
  process.exitCode = 1;
}
