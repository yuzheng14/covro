import { expect, it } from 'vitest';
import { shellKey } from '../../src/shared/shell';
import type { Project, ThreadView } from '../../src/shared/types';
import { UNASSIGNED_SCOPE } from '../../src/shared/workspace-scope';
import { shellContext } from '../../src/web/lib/shell-context';

const project = {
  id: 'same-id',
  name: 'Project',
  rootPath: '/project',
  workspaceKey: '/project',
  canonicalRoot: '/project',
  available: true,
} satisfies Project;
const thread = {
  id: 'same-id',
  projectId: null,
  title: 'Session',
  cwd: '/workspace',
  source: 'appServer',
  status: 'idle',
  managed: true,
  turns: [],
  actions: [],
} satisfies ThreadView;
const selected = { projectId: UNASSIGNED_SCOPE, selectedId: thread.id, thread };

it('separates equal project and thread IDs, preserving project-wide history', () => {
  const session = shellContext(selected, project);
  const assigned = shellContext({ projectId: project.id, selectedId: 'other' }, project);
  expect(session).toMatchObject({ name: thread.title, cwd: thread.cwd });
  expect(assigned).toMatchObject({ name: project.name, cwd: project.canonicalRoot });
  expect(shellKey(session.target!)).not.toBe(shellKey(assigned.target!));
});

it('never falls back to a project or stale detail during unassigned navigation', () => {
  for (const workspace of [
    { projectId: UNASSIGNED_SCOPE },
    { ...selected, selectedId: 'next' },
    { ...selected, thread: undefined },
    { ...selected, threadReadFailure: { id: thread.id } },
    { ...selected, thread: { ...thread, cwd: ' ' } },
    { ...selected, thread: { ...thread, projectId: project.id } },
  ]) {
    const context = shellContext(workspace, project);
    expect(context.target).toBeUndefined();
    expect(context.cwd).toBeUndefined();
    expect(context.unavailable).toBeTruthy();
  }
});
