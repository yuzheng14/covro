import { execFileSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { checkPullRequestTitle } from '../../scripts/check-pr-title.js';
import {
  planReleaseReferences,
  releaseBranch,
  type ReleasePullRequest,
} from '../../scripts/release-pr-references.ts';

vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }));

const repository = 'yuzheng14/covro';
const baseUrl = 'https://github.com/' + repository;
const head = 'b'.repeat(40);
const prefix = ':robot: I have created a release *beep* *boop*\n---\n\n';
const footer =
  '\n---\nThis PR was generated with [Release Please](https://github.com/googleapis/release-please).';
const title = '## [0.36.0](' + baseUrl + '/compare/v0.35.0...v0.36.0) (2026-12-31)';
const prior =
  '## [0.35.0](' + baseUrl + '/releases/tag/v0.35.0)\n\n* Preserved history, closes #628\n';
const issue = (number: number) => '[#' + number + '](' + baseUrl + '/issues/' + number + ')';
const commit = '([abcdef0](' + baseUrl + '/commit/' + 'abcdef0'.padEnd(40, '0') + '))';
const feature =
  '* **teams:** keeps the prose "window closes" ([#786](' + baseUrl + '/pull/786)) ' + commit;
// Release Please emits the same closing suffix for a Refs footer and a Closes footer.
const notes =
  title +
  '\n\n\n### Features\n\n' +
  feature +
  ', closes ' +
  issue(771) +
  ' ' +
  issue(628) +
  '\n' +
  '* A second entry ' +
  commit +
  ', closes ' +
  issue(771) +
  '\n' +
  '* A non-reference example with closes #42 in its subject ' +
  commit +
  '\n';
const safeNotes = notes.replaceAll(commit + ', closes ', commit + ', refs ');
const body = (entry: string) => prefix + entry + footer;
const changelog = (entry: string, history = prior) => '# Changelog\n\n' + entry + '\n' + history;
const published = () => '# Changelog\n\n' + prior;
const normalize = (prBody = body(notes), log = changelog(notes)) =>
  planReleaseReferences(repository, '0.36.0', prBody, log, published());

afterEach(() => vi.resetAllMocks());

it('neutralizes the mixed and repeated issue references from the #797 format while preserving links and history', () => {
  const result = normalize();
  expect(result).toEqual({ body: body(safeNotes), changelog: changelog(safeNotes) });
  expect(result.body).toContain('refs ' + issue(771) + ' ' + issue(628));
  expect(result.body.split(issue(771))).toHaveLength(3);
  expect(result.changelog).toContain(prior);
});

it('is idempotent and can resume after writing only one of the two surfaces', () => {
  const complete = normalize();
  expect(normalize(complete.body, complete.changelog)).toEqual(complete);
  expect(normalize(body(notes), complete.changelog)).toEqual(complete);
  expect(normalize(complete.body, changelog(notes))).toEqual(complete);
  expect(normalize()).toEqual(complete);
});

it('preserves content outside the generated section and release entries without references', () => {
  const manual = 'Manual introduction with the word closes.\n';
  const manualBody = prefix + manual + safeNotes + footer + '\nManual footer.';
  expect(normalize(manualBody, changelog(safeNotes)).body).toBe(manualBody);
  const entry = title + '\n\n### Bug Fixes\n\n' + feature + '\n';
  expect(normalize(body(entry), changelog(entry))).toEqual({
    body: body(entry),
    changelog: changelog(entry),
  });
});

it('rejects unexpected generated syntax, disagreeing notes, and edits to a past release', () => {
  expect(() => normalize(body(notes.replace(', closes ', ', Closes ')))).toThrow(
    'issue-reference format',
  );
  expect(() =>
    normalize(body(notes), changelog(notes).replace(title, 'Unpublished intro\n\n' + title)),
  ).toThrow('previously published');
  expect(() => normalize(body(notes.replace(issue(771), '#771')))).toThrow(
    'issue-reference format',
  );
  expect(() => normalize(body(notes.replace('second entry', 'different entry')))).toThrow(
    'disagree',
  );
  expect(() =>
    normalize(body(notes), changelog(notes, prior.replace('Preserved', 'Edited'))),
  ).toThrow('previously published');
  expect(() => normalize(body(notes).replace('This PR was generated', 'Unknown format'))).toThrow(
    'body format',
  );
});

function releasePr(prBody: string): ReleasePullRequest {
  return {
    number: 797,
    state: 'open',
    title: 'chore(main): release 0.36.0',
    body: prBody,
    labels: [{ name: 'autorelease: pending' }],
    base: { ref: 'main', repo: { full_name: repository } },
    head: { ref: releaseBranch, sha: head, repo: { full_name: repository } },
  };
}

function setGitHubResponse(pr: ReleasePullRequest, count: number | undefined, currentHead = head) {
  vi.mocked(execFileSync)
    .mockReturnValueOnce(changelog(safeNotes))
    .mockReturnValueOnce(
      JSON.stringify({
        data: {
          repository: {
            pullRequest: {
              body: pr.body,
              headRefOid: currentHead,
              state: 'OPEN',
              closingIssuesReferences: count === undefined ? undefined : { totalCount: count },
            },
          },
        },
      }),
    );
}

it('passes the final generated PR only when GitHub reports zero closing issues on the current body and head', () => {
  const pr = releasePr(body(safeNotes));
  setGitHubResponse(pr, 0);
  expect(() => checkPullRequestTitle(repository, '797', head, () => pr, published)).not.toThrow();

  setGitHubResponse(pr, 1);
  expect(() => checkPullRequestTitle(repository, '797', head, () => pr, published)).toThrow(
    'closingIssuesReferences',
  );
  setGitHubResponse(pr, undefined);
  expect(() => checkPullRequestTitle(repository, '797', head, () => pr, published)).toThrow(
    'closingIssuesReferences',
  );
  setGitHubResponse(pr, 0, 'c'.repeat(40));
  expect(() => checkPullRequestTitle(repository, '797', head, () => pr, published)).toThrow(
    'changed during validation',
  );
});

it('blocks raw generated references before asking GitHub and leaves ordinary PR closing footers alone', () => {
  const pr = releasePr(body(notes));
  vi.mocked(execFileSync).mockReturnValueOnce(changelog(notes));
  expect(() => checkPullRequestTitle(repository, '797', head, () => pr, published)).toThrow(
    'generated issue-closing',
  );
  expect(execFileSync).toHaveBeenCalledTimes(1);

  const ordinary = {
    ...pr,
    body: 'Feature description.\n\nCloses #628',
    head: { ...pr.head, ref: 'fix/feature' },
  };
  expect(() => checkPullRequestTitle(repository, '797', head, () => ordinary)).not.toThrow();
  expect(execFileSync).toHaveBeenCalledTimes(1);
});

it('blocks a release PR that rewrites old entries, even with no GitHub closing links', () => {
  const pr = releasePr(body(safeNotes));
  vi.mocked(execFileSync).mockReturnValueOnce(
    changelog(safeNotes, prior.replace('0.35.0', '0.35.7')),
  );
  expect(() => checkPullRequestTitle(repository, '797', head, () => pr, published)).toThrow(
    'previously published',
  );
  expect(execFileSync).toHaveBeenCalledTimes(1);
});
