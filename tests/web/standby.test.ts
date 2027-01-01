import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { StandbyList, StandbyMembers } from '../../src/web/teams/StandbyMembers';
import type { StandbyMember } from '../../src/shared/team-setup';

it('keeps the roster collapsed and labels queued, unconfirmed and failed assignments separately', () => {
  const members: StandbyMember[] = Array.from({ length: 7 }, (_, i) => ({
    threadId: 't' + i,
    projectId: 'p',
    teamName: 'Design',
    title: 'Sage',
    role: 'Owner ' + i,
    startup: i < 3 ? 'assigned' : 'standby',
  }));
  const entry = renderToStaticMarkup(createElement(StandbyMembers, { members }));
  expect(entry).toContain('7 人待启动');
  expect(entry).not.toContain('Sage');
  const listing = () => renderToStaticMarkup(createElement(StandbyList, { members }));
  expect(listing().match(/已分配，待交办/g)).toHaveLength(3);
  expect(listing().match(/待命/g)).toHaveLength(4);
  expect(listing().match(/Sage/g)).toHaveLength(7);
  members[0]!.startup = 'queued';
  members[1]!.startup = 'pending';
  members[2]!.startup = 'failed';
  expect(listing()).toMatch(/已排队.*待核对送达.*交办失败/);
  expect(listing()).not.toContain('执行中');
});
