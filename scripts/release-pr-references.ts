import { execFileSync } from 'node:child_process';

export const releaseBranch = 'release-please--branches--main--components--covro';
export const changelogPath = 'CHANGELOG.md';
export const manifestPath = '.release-please-manifest.json';
const firstVersion = /^## \[\d+\.\d+\.\d+\]\(/gm;

export type ReleasePullRequest = {
  number: number;
  state: string;
  title: string;
  body: string | null;
  labels: { name: string }[];
  base: { ref: string; repo: { full_name: string } };
  head: { ref: string; sha: string; repo: { full_name: string } | null };
};

export function isReleasePullRequest(repository: string, pr: ReleasePullRequest): boolean {
  return (
    pr.base?.repo?.full_name === repository &&
    pr.base.ref === 'main' &&
    pr.head?.repo?.full_name === repository &&
    pr.head.ref === releaseBranch
  );
}

export function releaseVersion(title: string): string {
  const version = /^chore\(main\): release (\d+\.\d+\.\d+)$/.exec(title)?.[1];
  if (!version) throw new Error('Unexpected Release Please title.');
  return version;
}

export function githubApi<T>(endpoint: string, input?: unknown, method?: 'PATCH'): T {
  const args = ['api', endpoint];
  if (input !== undefined) args.push('--method', method ?? 'POST', '--input', '-');
  const result = JSON.parse(
    execFileSync('gh', args, {
      input: input === undefined ? undefined : JSON.stringify(input),
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    }),
  );
  if (endpoint === 'graphql' && result?.errors) throw new Error('GitHub returned GraphQL errors.');
  return result as T;
}

export function readReleaseChangelog(repository: string, sha: string): string {
  return execFileSync(
    'gh',
    [
      'api',
      '-H',
      'Accept: application/vnd.github.raw+json',
      'repos/' + repository + '/contents/' + changelogPath + '?ref=' + sha,
    ],
    { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
  );
}

// Match only the pinned writer's reference suffix after the generated commit link.
// The parser has already combined Refs and Closes into the same list at this point.
function neutralizeEntry(entry: string, repository: string): string {
  const repoUrl = ('https://github.com/' + repository).replaceAll('.', '\\.');
  const commit = new RegExp(
    '^(\\* .* \\(\\[[a-f0-9]+\\]\\(' +
      repoUrl +
      '/commit/[a-f0-9]{40}\\)\\)), (close[sd]?|fix(?:es|ed)?|resolve[sd]?) ([^\\r\\n]+)',
    'gim',
  );
  const issues = new RegExp('^(?:\\[#\\d+\\]\\(' + repoUrl + '/issues/\\d+\\)(?: |$))+$');
  return entry.replace(commit, (_, line: string, keyword: string, references: string) => {
    if (keyword !== 'closes' || !issues.test(references))
      throw new Error('Unexpected generated issue-reference format.');
    return line + ', refs ' + references;
  });
}

export function planReleaseReferences(
  repository: string,
  version: string,
  body: string,
  changelog: string,
  previousChangelog?: string,
): { body: string; changelog: string } {
  const starts = [...changelog.matchAll(firstVersion)].map((match) => match.index);
  const start = starts[0];
  const end = starts[1] ?? changelog.length;
  if (start === undefined || !changelog.startsWith('## [' + version + '](', start)) {
    throw new Error('The first CHANGELOG section does not match the Release PR version.');
  }
  if (previousChangelog !== undefined) {
    const historyStart = [...previousChangelog.matchAll(firstVersion)][0]?.index;
    // Release Please inserts the new entry ahead of the previous first heading.
    // The current project's published history and prefix must survive byte-for-byte.
    if (
      historyStart === undefined ||
      changelog.slice(0, start) !== previousChangelog.slice(0, historyStart) ||
      changelog.slice(end) !== previousChangelog.slice(historyStart)
    ) {
      throw new Error('The Release PR changed previously published CHANGELOG content.');
    }
  }

  const bodyStart = body.indexOf('\n## [' + version + '](') + 1;
  const footer = body.lastIndexOf(
    '\n---\nThis PR was generated with [Release Please](https://github.com/googleapis/release-please).',
  );
  if (
    !body.startsWith(':robot: I have created a release *beep* *boop*\n---\n') ||
    bodyStart === 0 ||
    footer <= bodyStart
  ) {
    throw new Error('Unexpected Release Please body format.');
  }

  const bodyNotes = body.slice(bodyStart, footer);
  const changelogNotes = changelog.slice(start, end);
  const safeBodyNotes = neutralizeEntry(bodyNotes, repository);
  const safeChangelogNotes = neutralizeEntry(changelogNotes, repository);
  if (safeBodyNotes.trimEnd() !== safeChangelogNotes.trimEnd()) {
    throw new Error('Release PR and CHANGELOG notes disagree.');
  }

  return {
    body: body.slice(0, bodyStart) + safeBodyNotes + body.slice(footer),
    changelog: changelog.slice(0, start) + safeChangelogNotes + changelog.slice(end),
  };
}

export function assertNoClosingIssues(repository: string, pr: ReleasePullRequest): void {
  const [owner, name] = repository.split('/');
  const result = githubApi<{
    data?: {
      repository?: {
        pullRequest?: {
          body: string;
          headRefOid: string;
          state: string;
          closingIssuesReferences?: { totalCount: number };
        };
      };
    };
  }>('graphql', {
    query:
      'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){body headRefOid state closingIssuesReferences(first:1){totalCount}}}}',
    variables: { owner, name, number: pr.number },
  });
  const current = result.data?.repository?.pullRequest;
  if (
    !current ||
    current.state !== 'OPEN' ||
    current.headRefOid !== pr.head.sha ||
    current.body !== pr.body
  ) {
    throw new Error('The Release PR changed during validation. Retry on its current head.');
  }
  if (current.closingIssuesReferences?.totalCount !== 0) {
    throw new Error('Expected GitHub closingIssuesReferences to be empty for the Release PR.');
  }
}
