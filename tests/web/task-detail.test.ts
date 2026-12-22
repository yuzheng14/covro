import { describe, expect, it } from 'vitest';
import type { TeamInboxItem, TeamResult, TeamTask } from '../../src/shared/teams';
import { taskMaterials, pendingReceipt } from '../../src/web/teams/task-materials';
import { progressParts } from '../../src/web/teams/task-progress';

const source = { threadId: 'member', projectId: 'demo' };
const task: TeamTask = {
  id: 'task',
  title: 'Review',
  version: 12,
  status: 'done',
  assigneeThreadId: 'member',
  source,
  nextStep: '',
  waiting: null,
};
const result: TeamResult = {
  id: 'one',
  taskId: task.id,
  version: 2,
  title: 'Draft',
  audience: 'user',
  summary: 'Final',
  readVersion: 0,
  source,
  history: [{ title: 'Draft', version: 1, source, audience: 'leader', summary: 'Internal' }],
};
const receipt: TeamInboxItem = {
  id: 'a',
  kind: 'result',
  state: 'forwarded',
  resultId: 'one',
  resultVersion: 2,
  version: 7,
  text: 'Draft',
  history: [],
  source,
};

describe('task materials', () => {
  it('matches only the same task, result and revision, independently of the receipt version and name', () => {
    const older = { ...receipt, id: 'b', state: 'kept' as const, resultVersion: 1 };
    const renamed = { ...receipt, text: 'Earlier heading' };
    const different = { ...result, id: 'two', audience: 'leader' as const };
    const { forYou, handoffs, separate } = taskMaterials({ ...task, inbox: [renamed, older] }, [
      result,
      different,
    ]);
    expect(forYou).toEqual([{ title: 'Draft', version: 2, result, receipts: [renamed] }]);
    expect(handoffs).toEqual([
      { title: 'Draft', version: 2, result: different, receipts: [] },
      { title: 'Draft', version: 1, result, receipts: [older] },
    ]);
    expect(separate).toEqual([]);
    expect(pendingReceipt(receipt)).toBe(false);
  });

  it('retains independent questions, requests, unlinked material and receipts outside the current page', () => {
    const inbox: TeamInboxItem[] = [
      { ...receipt, kind: 'question' },
      { ...receipt, kind: 'collaboration' },
      { ...receipt, resultId: undefined },
      { ...receipt, resultVersion: undefined },
      { ...receipt, resultVersion: 3 },
      { ...receipt, resultId: 'elsewhere' },
    ];
    const items = taskMaterials({ ...task, inbox }, [
      result,
      { ...result, id: 'elsewhere', taskId: 'other' },
    ]);
    expect(items.separate).toEqual(inbox);
    expect(items.forYou[0]?.receipts).toEqual([]);
    expect(pendingReceipt(inbox[0]!)).toBe(true);
    expect(taskMaterials({ ...task, inbox: [receipt] }, []).separate).toEqual([receipt]);
    expect(taskMaterials(task, [])).toEqual({ forYou: [], handoffs: [], separate: [] });
  });

  it('keeps each processing log even when several receipts point to one revision', () => {
    const other = { ...receipt, id: 'other', state: 'needs_info' as const };
    const items = taskMaterials({ ...task, inbox: [receipt, other] }, [result]);
    expect(items.forYou).toHaveLength(1);
    expect(items.forYou[0]!.receipts).toEqual([receipt, other]);
    expect(pendingReceipt(other)).toBe(true);
  });
});

describe('task progress', () => {
  it('preserves raw targets, surrounding punctuation, whitespace and newlines', () => {
    const pr = 'https://github.com/org/project/pull/103?view=split';
    const comment = pr + '#issuecomment-781';
    const issue = 'https://github.com/org/project/issues/27';
    const text = 'Ready: ' + pr + '。\n（' + comment + '）  ' + issue + '.';
    const parts = progressParts(text);
    expect(parts).toEqual([
      'Ready: ',
      { url: pr, kind: 'pull', number: '103' },
      '。\n（',
      { url: comment, kind: 'comment', number: '103' },
      '）  ',
      { url: issue, kind: 'issues', number: '27' },
      '.',
    ]);
    expect(parts.map((part) => (typeof part === 'string' ? part : part.url)).join('')).toBe(text);
  });
  it('preserves query punctuation and recognizes file review comments', () => {
    const raw = 'https://github.com/org/demo/pull/15?tab=a%2Fb!';
    const review = 'https://github.com/org/demo/pull/15/files#discussion_r123';
    expect(progressParts(raw + ' ' + review)).toEqual([
      { url: raw, kind: 'pull', number: '15' },
      ' ',
      { url: review, kind: 'comment', number: '15' },
    ]);
  });

  it.each([
    'https://github.com.example/org/repo/pull/2',
    'https://github.com/org/repo/pull/2abc',
    'https://guest@github.com/org/repo/pull/2',
    'javascript:alert(1)',
    'https://example.org/?to=https://github.com/o/p/pull/1',
    'https://github.com/o/p/pull/1#other',
    'https://unknown.test/' + 'a'.repeat(512),
  ])('leaves unknown addresses alone (%s)', (text) => {
    expect(progressParts(text)).toEqual([text]);
  });
});
