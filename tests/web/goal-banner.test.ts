import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { GoalBanner } from '../../src/web/components/ThreadGoalDialog';
import type { ThreadGoal } from '../../src/shared/thread-goal';

const goal: ThreadGoal = {
  objective: 'Review the release',
  threadId: 'test',
  status: 'budgetLimited',
  tokenBudget: 5000,
  tokensUsed: 5234,
  timeUsedSeconds: 12,
  createdAt: 1,
  updatedAt: 2,
};
it('keeps the reported limit and exact usage accessible on historical goals', () => {
  const html = renderToStaticMarkup(createElement(GoalBanner, { goal, stale: true }));
  expect(html).toContain('上次已知：预算限制');
  expect(html).toContain('5234');
  expect(html).toContain('5.2K / 5K');
  expect(html).toContain('disabled');
});
it('does not infer the goal state or an upper bound from the token count', () => {
  const html = renderToStaticMarkup(
    createElement(GoalBanner, {
      goal: { ...goal, status: 'paused', tokenBudget: null },
      stale: false,
      onManage: () => {},
    }),
  );
  expect(html).toContain('已暂停');
  expect(html).not.toContain('<progress');
  expect(html).not.toContain('disabled');
});
