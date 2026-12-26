import { expect, it, vi } from 'vitest';
import type { TeamNode, TeamPageRequest, TeamPageData } from '../../src/shared/team-pages';
import { TeamReader } from '../../src/web/teams/page-reader';

const node = (id: string) => ({ task: { id } }) as TeamNode;
it('batches sibling expansions, including the partial final batch, in parent order', async () => {
  const batches: string[][] = [];
  const reader = new TeamReader(async <K extends keyof TeamPageData>(_kind: K, query: unknown) => {
    const ids = (query as TeamPageRequest<'children'>).branches.map((b) => b.parentTaskId!);
    batches.push(ids);
    return { pages: ids.map((id) => ({ total: 1, items: [node(id)] })) } as TeamPageData[K];
  });
  const resources = Array.from({ length: 41 }, (_, i) =>
    reader.resource('branch', { filter: 'all', parentTaskId: String(i) }),
  );
  await Promise.all(resources.map((r) => r.load()));
  expect(batches.map((b) => b.length)).toEqual([20, 20, 1]);
  expect(resources.map((r) => r.get().data?.items[0]?.task.id)).toEqual(batches.flat());
});
it('keeps the first page and retries only its failed cursor, without concurrent appends', async () => {
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce({ pages: [{ items: [node('2')], total: 2 }] });
  const reader = new TeamReader(fetch, { items: [node('1')], nextCursor: 'second', total: 2 });
  const roots = reader.resource('branch', { filter: 'overview' });
  expect(fetch).not.toHaveBeenCalled();
  await roots.load();
  expect(roots.get()).toMatchObject({ failed: true, data: { items: [node('1')] } });
  await Promise.all([roots.load(), roots.load()]);
  expect(roots.get().data?.items).toEqual([node('1'), node('2')]);
  expect(fetch.mock.calls.map((c) => c[1].branches[0].cursor)).toEqual(['second', 'second']);
  expect(reader.resource('branch', { filter: 'overview' })).toBe(roots);
});
