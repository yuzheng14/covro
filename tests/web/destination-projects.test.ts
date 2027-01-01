import { expect, it } from 'vitest';
import { destinationProjects } from '../../src/web/lib/destination-projects';
const project = (id: string, path: string, available = true) => ({
  id,
  name: 'Studio',
  canonicalRoot: path,
  rootPath: path,
  workspaceKey: id,
  available,
});
const items = [
  project('a', '/a/Studio'),
  project('alias', '/a/Studio'),
  project('b', '/b/Studio'),
  project('c', '/closed', false),
];
it('excludes the source and its aliases, and preserves distinct ids for duplicate names', () => {
  expect(destinationProjects(items, 'a', ' STUDIO ')).toEqual(items.slice(2));
  expect(destinationProjects(items, null, '/B/')).toEqual([items[2]]);
  expect(destinationProjects(items, 'a', '/a/')).toEqual([]);
});
it('keeps unavailable destinations disabled and never guesses a match', () => {
  expect(destinationProjects(items, 'a', 'closed')).toEqual([]);
  expect(destinationProjects(items, 'a', '').at(-1)?.available).toBe(false);
  expect(destinationProjects(items, 'a', 'other')).toEqual([]);
});
