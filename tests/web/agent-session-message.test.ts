import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { SessionMessage } from '../../src/shared/session-message';
import { AgentSessionMessage } from '../../src/web/components/AgentSessionMessage';

const sourceThreadId = 'sender-b23f70';
const targetThreadId = 'recipient-59ea08';

function render(
  direction: SessionMessage['direction'],
  status: SessionMessage['status'],
  peerTitle?: string,
) {
  return renderToStaticMarkup(
    createElement(AgentSessionMessage, {
      item: {
        id: 'message',
        type: 'userMessage',
        sessionMessage: { kind: 'agent', direction, status, sourceThreadId, targetThreadId },
        text: '  第一行\n   第二行\t' + '🧪'.repeat(120) + '只在详情中显示',
      },
      session: peerTitle ? { title: peerTitle, projectId: null } : undefined,
    }),
  );
}

for (const [direction, label, suffix] of [
  ['incoming', '来自其他 Agent', 'b23f70'],
  ['outgoing', '发给其他 Agent', '59ea08'],
] as const) {
  it.each([
    ['pending', '正在投递'],
    ['queued', '已排队'],
    ['delivered', '已送达'],
    ['failed', '投递失败'],
    ['unknown', '投递结果待核对'],
  ] as const)(
    `keeps a lone ${direction} %s message compact and labels its disclosure`,
    (state, status) => {
      const html = render(direction, state);
      expect(html).toContain(`aria-label="展开 ${label} · 会话 · ${suffix} · ${status}`);
      if (direction === 'incoming') expect(html).toContain('第一行 第二行');
      else expect(html).not.toContain('第一行');
      expect(html).not.toContain('href=');
      expect(html).not.toContain(sourceThreadId);
      expect(html).not.toContain(targetThreadId);
      expect(html).not.toContain('只在详情中显示');
      expect(html).not.toContain('�');
      expect(html).not.toMatch(/<details[^>]*\bopen\b/);
    },
  );
}

it('bounds both the visible title and accessible name at the first line and 80 code points', () => {
  const html = render('incoming', 'delivered', '  ' + '📦'.repeat(81) + '尾部\u2028任务说明');
  expect(html).toContain('📦'.repeat(80) + '…');
  expect(html).not.toContain('尾部');
  expect(html).not.toContain('任务说明');
});
