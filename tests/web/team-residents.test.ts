import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { it, expect } from 'vitest';
import type { Team } from '../../src/shared/teams';
import { TeamEditor } from '../../src/web/teams/TeamEditor';
import { TeamsClient } from '../../src/web/teams/client';
import { assigneeOptions, taskDraft } from '../../src/web/teams/board';

const team: Team = {
  id: 'group',
  name: 'Release',
  version: 3,
  leaderThreadId: 'lead',
  results: [],
  members: [
    { threadId: 'lead', projectId: 'app', available: true, title: 'Taylor' },
    { threadId: 'member', projectId: 'ui', available: true, title: 'Taylor', resident: true },
    { threadId: 'peer', projectId: 'ui', available: true, title: 'River', resident: true },
    { threadId: 'missing', projectId: 'docs', available: false, title: '', resident: true },
  ],
  memberRoles: [{ threadId: 'member', role: 'Design', responsibility: 'Spacing' }],
  tasks: [
    {
      id: 'task',
      title: 'Review',
      version: 1,
      status: 'assigned',
      assigneeThreadId: 'lead',
      nextStep: '',
      waiting: null,
      source: { threadId: 'lead', projectId: 'app' },
    },
  ],
};

it('shows resident controls outside the title row and keeps the leader independent', () => {
  const html = renderToStaticMarkup(
    createElement(TeamEditor, {
      initial: team,
      latest: team,
      projects: [],
      projectId: 'app',
      client: new TeamsClient(),
      onClose: () => {},
      onSource: async () => true,
    }),
  );
  expect(html.match(/aria-pressed="true"/g)).toHaveLength(3);
  expect(html).toContain('aria-pressed="false" aria-label="常驻成员 · Taylor"');
  expect(html).toContain('aria-pressed="true" aria-label="常驻成员 · Taylor"');
  expect(html.match(/class="teams-duty-row"/g)).toHaveLength(4);
  expect(html).toContain('Spacing');
});
it('lists available residents with roles first without changing the chosen assignee or source roster', () => {
  expect(assigneeOptions(team)).toEqual([
    { threadId: 'member', label: 'Taylor · ui · member · Design · 常驻' },
    { threadId: 'peer', label: 'River · 常驻' },
    { threadId: 'lead', label: 'Taylor · app · lead' },
  ]);
  expect(team.members[0]?.threadId).toBe('lead');
  expect(taskDraft(team.tasks[0]).assigneeThreadId).toBe('lead');
  expect(taskDraft().assigneeThreadId).toBeNull();
});
