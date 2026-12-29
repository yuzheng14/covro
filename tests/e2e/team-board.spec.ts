import { expect, test, type Page } from '@playwright/test';
import { build } from 'vite';
import { chooseSelectOption } from './helpers';
import {
  teamCommandSchema,
  type Team,
  type TeamCommand,
  type TeamSource,
} from '../../src/shared/teams';

const lead = { threadId: 'lead', projectId: 'app' };
const author = { threadId: 'author', projectId: null };
const team: Team = {
  id: 'launch',
  name: 'Release',
  leaderThreadId: 'lead',
  version: 2,
  members: [
    { ...lead, title: 'Editor', available: true },
    { ...author, title: 'Editor', available: true },
  ],
  tasks: [
    {
      id: 'item',
      title: 'Notes',
      version: 4,
      status: 'assigned',
      assigneeThreadId: 'author',
      source: lead,
      nextStep: 'Review',
      waiting: null,
    },
  ],
  results: [],
};

// Use the real React board inside a modal. Control snapshot timing independently of HTTP and polling.
const assets = new Map<string, string | Buffer>();
let entry: string;
test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    worker: { format: 'es' },
    build: { write: false, rolldownOptions: { input: 'tests/e2e/team-board-page.tsx' } },
  });
  if (!('output' in result)) throw new Error('Missing board fixture bundle');
  for (const file of result.output) {
    const url = '/' + file.fileName;
    if (file.type === 'chunk' && file.isEntry) entry = url;
    assets.set(url, file.type === 'chunk' ? file.code : Buffer.from(file.source));
  }
});

async function render(page: Page, data: Team) {
  await page.evaluate((value) => window.renderBoard(value), data);
}

async function mount(page: Page, initial = team, fail = 0) {
  const commands: TeamCommand[] = [];
  const sources: TeamSource[] = [];
  await page.exposeFunction('boardCommand', (value: TeamCommand) => {
    commands.push(teamCommandSchema.parse(value));
    if (commands.length <= fail) throw new Error('lost receipt');
    return { type: value.type, requestKey: value.requestKey, version: 1, replayed: false };
  });
  await page.exposeFunction('openBoardSource', (source: TeamSource) => sources.push(source));
  await page.route('**/board-fixture', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><dialog style="width:100%;max-width:100%"></dialog>',
    }),
  );
  await page.route('**/assets/*', (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({
      contentType: path.endsWith('.css') ? 'text/css' : 'text/javascript',
      body: assets.get(path),
    });
  });
  await page.goto('/board-fixture');
  for (const path of assets.keys())
    if (path.endsWith('.css')) await page.addStyleTag({ url: path });
  await page.addScriptTag({ type: 'module', url: entry });
  await render(page, initial);
  await expect(page.locator('.team-board')).toBeVisible();
  return { commands, sources };
}

test('registration retries use the original key, and assignment does not start work', async ({
  page,
}) => {
  const { commands } = await mount(page, { ...team, tasks: [] }, 1);
  await page.getByRole('button', { name: 'Add task' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add task' });
  await dialog.getByRole('textbox').first().fill('  Release notes  ');
  await chooseSelectOption(page, dialog.getByRole('combobox'), 'Editor · Unassigned · author');
  const save = dialog.getByRole('button', { name: 'Add task' });
  await save.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(commands).toHaveLength(2);
  expect(commands[1]).toEqual(commands[0]);
  expect(commands[0]).toEqual({
    type: 'createTask',
    requestKey: expect.any(String),
    teamId: team.id,
    title: 'Release notes',
    assigneeThreadId: 'author',
    nextStep: '',
  });
});

test('records pickup explicitly and discards a stale edit only on request', async ({ page }) => {
  const { commands } = await mount(page);
  await page.locator('.tb-row').click();
  const edit = page.getByRole('button', { name: /Edit task/ });
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Edit task' });
  await chooseSelectOption(page, dialog.getByLabel('Status'), 'In progress');
  await dialog.getByText('Save').click();
  await expect(dialog).toHaveCount(0);
  expect(commands[0]).toMatchObject({
    type: 'updateTask',
    expectedVersion: 4,
    status: 'in_progress',
  });
  await edit.click();
  await dialog.getByLabel('Next step').fill('Draft');
  await render(page, {
    ...team,
    tasks: [{ ...team.tasks[0]!, version: 5, assigneeThreadId: 'lead', nextStep: 'Updated' }],
  });
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByLabel('Next step')).toHaveValue('Draft');
  await dialog.getByText('Open latest').click();
  await expect(dialog.getByLabel('Next step')).toHaveValue('Updated');
  await chooseSelectOption(page, dialog.getByLabel('Assignee'), 'Editor · Unassigned · author');
  await dialog.getByText('Save').click();
  await expect(dialog).toHaveCount(0);
  expect(commands[1]).toEqual({
    type: 'updateTask',
    teamId: team.id,
    taskId: 'item',
    expectedVersion: 5,
    assigneeThreadId: 'author',
    requestKey: expect.any(String),
  });
});

test('keyboard changes to a wait stay inside the task dialog on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const { commands } = await mount(page);
  await page.locator('.tb-row').click();
  await page.getByRole('button', { name: /Edit task/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit task' });
  await chooseSelectOption(page, dialog.getByLabel('Status'), 'Blocked');
  const wait = dialog.getByRole('combobox', { name: 'Waiting for' });
  await wait.press('Space');
  await expect(dialog.getByRole('option', { name: 'Needs your input' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('option', { name: 'Awaiting verification' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('option', { name: 'Waiting on others' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(wait).toBeFocused();
  await dialog.getByLabel('Who can unblock this?').fill('Reviewer');
  await dialog.getByLabel('What’s blocking this task?').fill('Review notes');
  await dialog.getByText('Save').click();
  await expect(dialog).toHaveCount(0);
  expect(commands).toMatchObject([
    {
      type: 'updateTask',
      expectedVersion: 4,
      status: 'blocked',
      waiting: { kind: 'other', target: 'Reviewer', reason: 'Review notes' },
    },
  ]);
});

test('opens only the original question, stops when the member becomes unavailable and clears drafts on team switch', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const source = { ...author, turnId: 'turn', itemId: 'question' };
  const waiting: Team = {
    ...team,
    tasks: [
      {
        ...team.tasks[0]!,
        status: 'blocked',
        waiting: { kind: 'user', audience: 'user', reason: 'Cover?', source },
      },
    ],
  };
  const { commands, sources } = await mount(page, waiting);
  const question = page.getByRole('button', { name: /Cover/ });
  await expect(question).toContainText('Open question');
  await question.click();
  await expect.poll(() => sources).toEqual([source]);
  const report = { ...author, turnId: 'report' };
  for (const [location, label] of [
    [report, 'Open reporting turn'],
    [author, 'Open session'],
  ] as const) {
    await render(page, {
      ...waiting,
      tasks: [
        {
          ...waiting.tasks[0]!,
          waiting: { kind: 'user', audience: 'user', reason: 'Cover?', source: location },
        },
      ],
    });
    await expect(question).toContainText(label);
    await question.click();
    await expect.poll(() => sources.at(-1)).toEqual(location);
  }
  await render(page, {
    ...waiting,
    members: [team.members[0]!, { ...team.members[1]!, available: false }],
  });
  await expect(question).toBeDisabled();
  await page.locator('.tb-row').click();
  await page.getByRole('button', { name: /Edit task/ }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('Save')).toBeDisabled();
  const assignee = page.getByRole('combobox', { name: 'Assignee' });
  await expect(assignee).toHaveText('Session unavailable');
  await assignee.click();
  await expect(page.getByRole('option', { name: 'Session unavailable' })).toBeDisabled();
  await page.getByRole('option', { name: 'Unassigned', exact: true }).click();
  await expect(assignee).toHaveText('Unassigned');
  await expect(page.getByText('Save')).toBeEnabled();
  await render(page, { ...team, id: 'other', tasks: [] });
  await expect(page.getByRole('dialog', { name: 'Edit task' })).toHaveCount(0);
  expect(commands).toEqual([]);
});

const first = {
  audience: 'user' as const,
  id: 'release',
  taskId: 'item',
  version: 1,
  title: 'Launch copy',
  summary: 'One\n\nTwo  ',
  readVersion: 0,
  source: { ...author, itemId: 'post' },
  history: [],
  url: 'https://example.org/release',
  filePath: 'demo/release.txt',
};
const published: Team = {
  ...team,
  tasks: [
    {
      ...team.tasks[0]!,
      status: 'blocked',
      waiting: { kind: 'user', audience: 'user', reason: 'Cover?' },
    },
  ],
  results: [first],
};

test('overview rows have equal insets and concentric corners on desktop and mobile', async ({
  page,
}) => {
  const long = 'ReleaseNotes'.repeat(18);
  await mount(page, {
    ...published,
    tasks: [
      { ...published.tasks[0]!, title: long },
      { ...team.tasks[0]!, id: 'other' },
    ],
    results: [{ ...first, title: long }],
  });
  const card = page.locator('.tv-overview .tb-task').filter({ has: page.locator('.tv-delivery') });
  await expect(card.locator(':scope > *')).toHaveCount(3);
  await card.locator('.tb-row').focus();
  await page.keyboard.press('Tab');
  await expect(card.locator('.tv-copy button')).toBeFocused();
  await expect(card.locator('.tv-copy button')).toHaveCSS('outline-style', 'solid');

  async function check(border: number, padding: number, outer: number) {
    const layout = await card.evaluate((task) => {
      const box = task.getBoundingClientRect();
      const corners = (element: Element) => {
        const css = getComputedStyle(element);
        return [
          css.borderTopLeftRadius,
          css.borderTopRightRadius,
          css.borderBottomRightRadius,
          css.borderBottomLeftRadius,
        ].map(parseFloat);
      };
      const rows = Array.from(task.children);
      const rects = rows.map((row) => row.getBoundingClientRect());
      return {
        edges: [
          rects[0]!.top - box.top,
          box.bottom - rects.at(-1)!.bottom,
          ...rects.flatMap((row) => [row.left - box.left, box.right - row.right]),
        ],
        gaps: rects.slice(1).map((row, i) => row.top - rects[i]!.bottom),
        outer: corners(task),
        inner: rows.flatMap(corners),
        overflow: [task, ...rows].map((el) => el.scrollWidth - el.clientWidth),
      };
    });
    for (const edge of layout.edges) expect(edge).toBeCloseTo(border + padding, 1);
    for (const gap of layout.gaps) expect(gap).toBeCloseTo(padding, 1);
    for (const radius of layout.outer) expect(radius).toBe(outer);
    for (const radius of layout.inner) expect(radius).toBe(Math.max(0, outer - border - padding));
    expect(Math.max(...layout.overflow)).toBe(0);
  }

  for (const width of [1440, 960, 390, 320]) {
    await page.setViewportSize({ width, height: 840 });
    await card.locator('.tb-row').hover();
    await check(1, 6, 16);
    // At intermediate widths the label wraps, but its icon stays alongside it.
    const label = card.locator('.tb-questions .tv-kind');
    const textBox = (await label.boundingBox())!;
    const icon = (await label.locator('svg').boundingBox())!;
    expect(icon.y + icon.height / 2).toBeCloseTo(textBox.y + textBox.height / 2, 1);
    if (width <= 390) {
      const clearance = await card.locator('.tv-copy button').evaluate((source) => {
        const css = getComputedStyle(source);
        const action = source.closest('.tv-line')!.querySelector('.button')!;
        return (
          source.getBoundingClientRect().top -
          parseFloat(css.outlineWidth) -
          parseFloat(css.outlineOffset) -
          action.getBoundingClientRect().bottom
        );
      });
      expect(clearance).toBeGreaterThanOrEqual(0);
      for (const button of await card.getByRole('button').all()) {
        const rect = await button.boundingBox();
        expect(Math.min(rect!.width, rect!.height)).toBeGreaterThanOrEqual(44);
      }
    }
  }
  // A different border or inset must not leave a hard-coded inner radius behind.
  await card.evaluate((el) => {
    el.style.setProperty('--border-width', '2px');
    el.style.setProperty('--card-inset', '8px');
  });
  await check(2, 8, 16);
  await card.evaluate((el) => el.style.setProperty('--card-radius', '8px'));
  await check(2, 8, 8);
});

test('a live revision never moves the reader, acknowledges a successor or resolves a wait', async ({
  page,
}) => {
  let copied = '';
  await page.exposeFunction('writeSummary', (text: string) => {
    copied = text;
  });
  await page.addInitScript(
    "Object.defineProperty(navigator,'clipboard',{value:{writeText:window.writeSummary}})",
  );
  const { commands, sources } = await mount(page, published);
  const card = page.locator('.tb-results>button');
  await expect(card).toHaveCount(1);
  expect(commands).toEqual([]);
  await card.click();
  const dialog = page.locator('.team-board-dialog');
  await expect(dialog.getByRole('link')).toHaveAttribute('rel', 'noopener noreferrer');
  await expect
    .poll(() => commands)
    .toEqual([
      {
        type: 'markRead',
        version: 1,
        resultId: first.id,
        teamId: team.id,
        requestKey: expect.any(String),
      },
    ]);
  const second = {
    ...first,
    version: 2,
    title: 'Final copy',
    summary: 'Ready',
    source: lead,
    history: [first],
  };
  await render(page, { ...published, results: [second] });
  const versions = dialog.getByRole('combobox', { name: 'Version history' });
  await expect(versions).toHaveText('Version 1');
  await versions.click();
  await expect(dialog.getByRole('option', { name: 'Version 1' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(versions).toBeFocused();
  await dialog.getByText('Copy summary').click();
  await expect.poll(() => copied).toBe(first.summary);
  await render(page, { ...published, results: [{ ...second, readVersion: 1 }] });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(second.title);
  expect(commands).toHaveLength(1);
  await chooseSelectOption(page, versions, 'Latest · v2');
  await expect(dialog.getByText('Ready')).toBeVisible();
  await expect.poll(() => commands.map((c) => c.type === 'markRead' && c.version)).toEqual([1, 2]);
  await chooseSelectOption(page, versions, 'Version 1');
  await expect(dialog.getByText('Copy summary')).toBeVisible();
  await expect(dialog.getByRole('status')).toHaveText('Read');
  await dialog.getByText(/Open message/).click();
  await expect.poll(() => sources).toEqual([first.source]);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.tb-questions').getByText('Cover?', { exact: true })).toBeVisible();
  expect(commands).toHaveLength(2);
});

test('hidden details wait for visibility and a failed read retries only the displayed version', async ({
  page,
}) => {
  const { commands } = await mount(page, published, 1);
  await page.evaluate(() =>
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }),
  );
  await page.locator('.tb-results>button').click();
  await expect(page.locator('.tb-summary')).toBeVisible();
  expect(commands).toEqual([]);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => commands).toHaveLength(2);
  expect(commands[1]).toEqual(commands[0]);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

for (const width of [1280, 320]) {
  test(`file access uses the revision source and closes safely at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    const reads: string[] = [];
    await page.route('**/api/threads/**', (route) => {
      reads.push(new URL(route.request().url()).pathname);
      return route.fulfill({ json: { content: 'Original source', path: first.filePath } });
    });
    await mount(page, published);
    await page.locator('.tb-results>button').click();
    const open = page.getByRole('button', { name: 'release.txt' });
    await open.click();
    await expect(page.getByText('Original source')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.file-preview')).toHaveCount(0);
    await expect(open).toBeFocused();
    await open.click();
    await expect(page.getByText('Original source')).toBeVisible();
    expect(new Set(reads)).toEqual(new Set(['/api/threads/author/text']));
    await render(page, {
      ...published,
      results: [
        { ...first, filePath: undefined, fileUnavailable: true, url: 'javascript:alert(1)' },
      ],
    });
    await expect(page.locator('.file-preview')).toHaveCount(0);
    await expect(page.getByText(/File missing/)).toBeVisible();
    await expect(page.getByRole('link')).toHaveCount(0);
    await expect(page.locator('.tb-summary')).toBeVisible();
    await expect(page.getByRole('button', { name: /Open message/ })).toBeEnabled();
  });
}

test('wraps long content and keeps the conclusion when copy and attachment preview are unavailable', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript("Object.defineProperty(navigator,'clipboard',{value:undefined})");
  const line = 'w'.repeat(300);
  const summary = `[${line}](https://example.org/review#comment)`;
  const { commands } = await mount(page, {
    ...team,
    results: [{ ...first, title: line, summary, filePath: 'release.bin', readVersion: 1 }],
  });
  await expect(page.locator('.tb-results>button')).toContainText('Latest result');
  await page.locator('.tb-results>button').click();
  const dialog = page.locator('.team-board-dialog');
  await dialog.getByText('Copy summary').click();
  await expect(dialog.getByRole('alert')).toContainText('manually');
  const source = dialog.getByRole('textbox', { name: 'Markdown source' });
  await expect(source).toHaveValue(summary);
  await expect(source).not.toBeEditable();
  await source.focus();
  expect(await source.evaluate((field: HTMLTextAreaElement) => field.selectionEnd)).toBe(
    summary.length,
  );
  await expect(dialog.getByText(/Preview unavailable/)).toBeVisible();
  await expect(dialog.locator('.tb-summary')).toHaveText(line);
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  expect(commands).toEqual([]);
});

test('an emptied overview section resets without moving focus or closing its neighbor', async ({
  page,
}) => {
  const blocked = {
    ...team.tasks[0]!,
    status: 'blocked',
    waiting: { kind: 'other', target: 'Press', reason: 'Queue' },
  } satisfies Team['tasks'][number];
  const extra = { ...blocked, id: 'extra', parentTaskId: blocked.id };
  const data = { ...team, tasks: [blocked, extra], results: [{ ...first, readVersion: 1 }] };
  const { commands } = await mount(page, data);
  const issues = page.getByRole('button', { name: 'More issues 1', exact: true });
  const delivery = page.locator('.tv-delivery .tb-results>button');
  await issues.click();
  await delivery.focus();
  await render(page, { ...data, tasks: [blocked] });
  await expect(issues).toHaveCount(0);
  await render(page, { ...data, tasks: [blocked, { ...extra, id: 'next' }] });
  await expect(issues).toHaveAttribute('aria-expanded', 'false');
  await expect(delivery).toBeFocused();
  await issues.press('Space');
  await render(page, { ...data, results: [] });
  await expect(delivery).toHaveCount(0);
  await render(page, data);
  await expect(delivery).toBeVisible();
  await expect(issues).toBeFocused();
  await expect(issues).toHaveAttribute('aria-expanded', 'true');
  expect(commands).toEqual([]);
});

test('closed tasks with unread results stay folded until opened and restore focus after reading', async ({
  page,
}) => {
  const closed = { ...team.tasks[0]!, status: 'done' as const };
  const internal = { ...first, id: 'note', title: 'Internal draft', audience: 'leader' as const };
  const data = { ...team, tasks: [closed], results: [first, internal] };
  const { commands } = await mount(page, data);
  const card = page.locator('.tb-results > button');
  const show = page.getByRole('button', { name: 'Closed tasks 1', expanded: false });
  await expect(show).toBeVisible();
  await expect(card).toHaveCount(0);
  await show.click();
  await card.press('Enter');
  await expect.poll(() => commands.map((c) => c.type)).toEqual(['markRead']);
  const read = { ...data, results: [{ ...first, readVersion: 1 }, internal] };
  await render(page, read);
  await expect(page.locator('.team-board-dialog [role="status"]')).toHaveText('Read');
  await expect(card).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(card).toBeFocused();
  await page.getByRole('button', { name: 'Closed tasks 1', expanded: true }).press('Space');
  await expect(show).toBeFocused();
  await expect(page.getByText('All tasks are closed')).toBeVisible();
  await show.click();
  await expect(page.locator('.tb-row')).toBeVisible();
  await expect(page.locator('.tv-overview')).not.toContainText(internal.title);
  await render(page, { ...read, id: 'other' });
  await expect(show).toBeVisible();
  await expect(page.locator('.tb-row')).toHaveCount(0);
  await render(page, { ...read, id: 'other', results: [{ ...first, taskId: 'missing' }] });
  await expect(card).toHaveCount(0);
  await expect(page.getByText('All tasks are closed')).toBeVisible();
  expect(commands).toHaveLength(1);
});

test('one public snapshot surfaces among seven cards and handoffs never send a read receipt', async ({
  page,
}) => {
  const notes = Array.from({ length: 5 }, (_, i) => ({
    ...first,
    id: 'note-' + i,
    title: 'Internal check ' + i,
    audience: i === 0 ? undefined : ('leader' as const),
  }));
  const articles = [...notes, first, { ...first, id: 'roles', title: 'Role guide' }];
  const { commands } = await mount(page, { ...team, results: articles });
  const inbox = page.locator('.tb-results');
  await expect(inbox.getByRole('button')).toHaveCount(1);
  await expect(inbox.getByText('Role guide')).toHaveCount(0);
  await expect(inbox.getByText('Launch copy')).toBeVisible();
  await expect(page.getByText('Internal check 1', { exact: false })).not.toBeVisible();
  await page.locator('.tb-row').click();
  await page.locator('.handoffs > button').click();
  await page.locator('.ti-title').filter({ hasText: 'Internal check 1' }).click();
  const dialog = page.locator('.team-board-dialog');
  await expect(dialog.locator('.tb-summary')).toBeVisible();
  await expect(dialog.getByText('Read', { exact: true })).toHaveCount(0);
  await dialog.getByText('Show in For you').click();
  await expect
    .poll(() => commands)
    .toEqual([
      {
        type: 'setResultAudience',
        teamId: team.id,
        resultId: 'note-1',
        expectedVersion: 1,
        audience: 'user',
        requestKey: expect.any(String),
      },
    ]);
  await render(page, {
    ...team,
    results: articles.map((r) =>
      r.id === 'note-1' ? { ...r, audience: 'user', version: 2, history: [r] } : r,
    ),
  });
  await expect(dialog).toHaveCount(0);
  await page.locator('.tb-back').click();
  await expect(inbox.getByRole('button')).toHaveCount(1);
  await expect(inbox).toContainText('Internal check 1');
  expect(commands).toHaveLength(1);
});

test('reading a public delivery never exposes internal revisions outside its task', async ({
  page,
}) => {
  const old = { ...first, audience: 'leader' as const, summary: 'Internal draft' };
  const visible = { ...first, version: 2, history: [old] };
  const { commands } = await mount(page, { ...team, results: [visible] });
  await page.locator('.tb-results>button').click();
  const dialog = page.locator('.team-board-dialog');
  await expect(dialog.getByRole('combobox')).toHaveCount(0);
  await expect(dialog).not.toContainText(old.summary);
  await expect.poll(() => commands).toHaveLength(1);
  await render(page, { ...team, results: [{ ...visible, readVersion: 2 }] });
  await expect(dialog.locator('.tb-summary')).toHaveText(first.summary);
  await page.keyboard.press('Escape');
  await page.locator('.tb-row').click();
  const personal = page.locator('.forYou');
  await expect(personal.locator('.td-excerpt')).toHaveText(first.summary);
  await expect(personal).not.toContainText(old.summary);
  await personal.locator('.ti-title').click();
  await dialog.getByRole('button', { name: 'Earlier versions' }).click();
  await chooseSelectOption(page, dialog.getByRole('combobox'), 'Version 1');
  await expect(dialog.locator('.tb-summary')).toHaveText(old.summary);
  expect(commands).toEqual([expect.objectContaining({ type: 'markRead', version: 2 })]);
});

test('the same ids in another team do not inherit the tree, filter or reader', async ({ page }) => {
  const { commands } = await mount(page, published);
  await page.getByRole('button', { name: 'Task tree' }).click();
  await page.getByRole('button', { name: 'Issues only' }).click();
  await expect(page.locator('.tv-task')).toContainText('Notes');
  await render(page, { ...team, id: 'other' });
  await expect(page.getByRole('button', { name: 'Overview' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('.tv-tree, .tb-results, .tf-question')).toHaveCount(0);
  await page.getByRole('button', { name: 'Task tree' }).click();
  await expect(page.getByRole('button', { name: 'Issues only' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(commands).toEqual([]);
});

test.describe('leader activity in task details', () => {
  test.use({ hasTouch: true });
  test('keeps the original report, signed history and user read position separate at 320px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 680 });
    const source = { ...author, turnId: 'original' };
    const actor = { kind: 'agent', threadId: 'lead' } as const;
    const task = {
      ...team.tasks[0]!,
      inbox: [
        {
          id: 'a',
          version: 3,
          kind: 'collaboration',
          source,
          text: 'Internal request',
          state: 'needs_info',
          history: [
            { actor, state: 'claimed' },
            { actor, state: 'needs_info', note: 'More details' },
          ],
        },
        {
          id: 'b',
          version: 2,
          kind: 'result',
          source,
          text: 'Second draft',
          resultVersion: 2,
          resultId: 'draft',
          state: 'kept',
          history: [{ actor, state: 'kept', note: 'x'.repeat(120) }],
        },
      ],
    } satisfies Team['tasks'][number];
    const data = { ...team, tasks: [task] };
    const { commands, sources } = await mount(page, data);
    await expect(page.getByText('Internal request')).toHaveCount(0);
    await page.locator('.tb-row').tap();
    const inbox = page.locator('.ti-inbox');
    const toggle = inbox.locator(':scope > button');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.press('Enter');
    await expect(inbox.getByText('Internal request')).toBeVisible();
    await toggle.press('Enter');
    await expect(inbox.getByText('Internal request')).toBeHidden();
    await toggle.press('Space');
    await expect(inbox.getByText('Internal request')).toBeVisible();
    await expect(inbox).toContainText('Awaiting member details');
    await expect(inbox).toContainText('Material · v2');
    await expect(inbox.locator('.ti-note')).toContainText('lead');
    await inbox.locator('.ti-history > button').first().tap();
    await expect(inbox.locator('.ti-note')).toBeHidden();
    await expect(inbox.locator('li').first()).toContainText('Claimed');
    await expect(inbox.locator('li').first()).toContainText('lead');
    expect(await inbox.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await inbox.locator('.ti-origin').first().tap();
    await expect.poll(() => sources).toEqual([source]);
    await render(page, { ...data, members: [team.members[0]!] });
    await expect(inbox.locator('.ti-origin').first()).toBeDisabled();
    expect(commands).toEqual([]);
  });
});

test('one task delivery keeps its receipt, older draft and user read position separate', async ({
  page,
}) => {
  const draft = { ...first, audience: 'leader' as const, summary: 'Private draft' };
  const result = { ...first, version: 2, history: [draft] };
  const actor = { kind: 'agent' as const, threadId: 'lead' };
  const receipt = {
    id: 'receipt',
    version: 6,
    state: 'forwarded' as const,
    kind: 'result' as const,
    text: first.title,
    source: first.source,
    resultId: first.id,
    resultVersion: 2,
    history: [
      { actor, state: 'claimed' as const, resultVersion: 1 },
      { actor, state: 'forwarded' as const, resultVersion: 2 },
    ],
  };
  const task = { ...team.tasks[0]!, status: 'done' as const, inbox: [receipt] };
  const data = { ...team, tasks: [task], results: [result] };
  const { commands, sources } = await mount(page, data);
  await page.locator('.tv-closed').click();
  await expect(page.locator('.tv-overview')).not.toContainText('Private draft');
  await page.locator('.tb-row').press('Enter');
  const detail = page.locator('.tb-current');
  await expect(detail.getByText(first.title, { exact: true })).toHaveCount(1);
  await expect(detail.locator('.forYou h3')).toHaveText('For you');
  await expect(detail.locator('.td-excerpt')).toHaveText(first.summary);
  await expect(detail.locator('.ti-title')).not.toContainText('v2');
  await expect(detail.locator('.tb-next, .ti-state, .ti-origin')).toHaveCount(0);
  await expect(detail.locator('.handoffs > button')).toHaveAttribute('aria-expanded', 'false');
  await detail.locator('.handoffs > button').press('Enter');
  await expect(detail.locator('.handoffs')).toContainText('v2');
  await expect(detail.locator('.ti-state')).toHaveText('Shared with user');
  const history = detail.locator('.ti-history > button');
  await history.press('Space');
  await expect(history).toHaveAttribute('aria-expanded', 'true');
  await expect(detail.locator('li')).toHaveCount(2);
  await expect(detail.locator('li').first()).toContainText('v1');
  await detail.locator('.ti-origin').click();
  await expect.poll(() => sources).toEqual([first.source]);
  expect(commands).toEqual([]);
  await detail.locator('.handoffs > button').press('Enter');
  await render(page, {
    ...data,
    tasks: [{ ...task, inbox: [{ ...receipt, resultVersion: 1, state: 'kept' }] }],
  });
  await expect(detail.locator('.forYou .ti-state')).toHaveCount(0);
  await detail.locator('.handoffs > button').press('Enter');
  await expect(detail.locator('.handoffs .ti-new')).toHaveCount(0);
  await detail.locator('.handoffs .ti-title').click();
  await expect(page.locator('.tb-summary')).toHaveText('Private draft');
  await page.keyboard.press('Escape');
  expect(commands).toEqual([]);
  await detail.locator('.forYou .ti-title').click();
  await expect(page.locator('.tb-summary')).toHaveText(first.summary);
  await expect
    .poll(() => commands)
    .toEqual([expect.objectContaining({ type: 'markRead', resultId: first.id, version: 2 })]);
});

test('progress keeps original links and keyboard navigation on a narrow completed parent', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const copied: string[] = [];
  await page.exposeFunction('copyProgressLink', (text: string) => copied.push(text));
  await page.addInitScript(
    "Object.defineProperty(navigator,'clipboard',{value:{writeText:window.copyProgressLink}})",
  );
  const pr = 'https://github.com/octo/releases/pull/123?check=build';
  const comment = pr + '#issuecomment-10000';
  const plain = 'https://example.org/' + 'z'.repeat(260);
  const task = {
    ...team.tasks[0]!,
    title: 'Release' + 'x'.repeat(180),
    status: 'done' as const,
    nextStep: 'Finished ' + pr + '。\n' + comment + ' ' + plain,
  };
  const { commands } = await mount(page, {
    ...team,
    tasks: [task, { ...task, id: 'child', parentTaskId: task.id, title: 'Child' }],
  });
  await page.locator('.tv-closed').press('Enter');
  const row = page.locator('.tb-row').first();
  await row.press('Enter');
  const detail = page.locator('.tb-current');
  await expect(detail).toBeFocused();
  await expect(detail.locator('.ti-inbox,.tf-task-decision,summary')).toHaveCount(0);
  await expect(detail.locator('.td-empty')).toHaveText('No result shared yet');
  await expect(detail.locator('.tb-next, .tb-metrics')).toHaveCount(0);
  await detail.locator('.tb-info > button').press('Enter');
  const link = detail.getByRole('link', { name: 'PR #123' });
  await expect(link).toHaveAttribute('href', pr);
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(detail.locator('.tb-next')).toContainText(plain);
  await expect(detail.getByRole('link', { name: 'Comment on #123' })).toHaveAttribute(
    'href',
    comment,
  );
  await detail.getByRole('button', { name: 'Copy link to Comment on #123' }).press('Enter');
  await expect.poll(() => copied).toEqual([comment]);
  expect(await detail.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  expect(commands).toEqual([]);
});

test('a result page replaces the standalone receipt without dropping same-title siblings', async ({
  page,
}) => {
  const receipt = {
    kind: 'result' as const,
    id: 'note',
    version: 2,
    resultVersion: 1,
    resultId: first.id,
    text: first.title,
    history: [
      {
        actor: { kind: 'agent' as const, threadId: author.threadId },
        state: 'pending' as const,
        note: 'Ready for review',
      },
    ],
    state: 'pending' as const,
    source: author,
  };
  const task = { ...team.tasks[0]!, status: 'in_progress' as const, inbox: [receipt] };
  const data = { ...team, tasks: [task] };
  const { commands } = await mount(page, data);
  await page.locator('.tb-row').click();
  const inbox = page.locator('.handoffs');
  await expect(inbox.locator(':scope > button')).toHaveAttribute('aria-expanded', 'false');
  await expect(inbox.getByText(first.title)).toBeHidden();
  await expect(page.locator('.tb-next')).toHaveText(task.nextStep);
  await inbox.locator(':scope > button').click();
  await expect(inbox.getByText(first.title)).toBeVisible();
  await expect(inbox.locator('.ti-title')).toHaveCount(0);
  await expect(inbox.locator(':scope > button > span')).toHaveCount(0);
  const row = { ...first, audience: 'leader' as const };
  await render(page, { ...data, results: [row, { ...row, id: 'second', summary: 'Other' }] });
  await expect(inbox.getByText(first.title, { exact: true })).toHaveCount(2);
  await expect(inbox.locator('.ti-entry')).toHaveCount(2);
  await expect(inbox.locator(':scope > button > span')).toHaveCount(0);
  await expect(inbox.locator('.ti-entry').first()).toContainText('Awaiting leader');
  await expect(inbox.locator('.ti-entry').last().locator('.ti-state')).toHaveCount(0);
  await expect(inbox.locator('.ti-note')).toHaveText('Ready for review');
  await inbox.locator('.ti-history > button').click();
  await expect(inbox.locator('.ti-note')).toBeHidden();
  await expect(inbox.locator('li')).toContainText('Ready for review');
  expect(commands).toEqual([]);
  await inbox.locator('.ti-title').last().click();
  await expect(page.locator('.tb-summary')).toHaveText('Other');
  expect(commands).toEqual([]);
});

test('overview shows both kinds of requests above deliveries and keeps team waits internal', async ({
  page,
}) => {
  const root = { ...team.tasks[0]!, status: 'in_progress' as const };
  const common = { ...published.tasks[0]!, parentTaskId: root.id };
  const approval = { ...common, id: 'choice', title: 'Channel' };
  const acceptance = {
    ...common,
    id: 'qa',
    title: 'Keyboard',
    waiting: {
      kind: 'user' as const,
      audience: 'user' as const,
      reason: 'Retest on Edge',
      requestType: 'acceptance' as const,
      acceptance: { steps: 'Close keyboard', expected: 'Bottom bar stays visible' },
    },
  };
  const blocked = {
    ...common,
    id: 'delay',
    title: 'Device',
    waiting: { kind: 'user' as const, audience: 'leader' as const, reason: 'Internal review' },
  };
  const done = { ...root, id: 'docs', title: 'Guide', status: 'done' as const };
  const { commands } = await mount(page, {
    ...team,
    tasks: [
      { ...root, id: 'work', title: 'Other work' },
      done,
      root,
      approval,
      acceptance,
      blocked,
    ],
    results: [{ ...first, taskId: done.id }],
  });
  const board = page.locator('.tv-overview');
  await expect(board.locator('.tb-row strong')).toHaveText(['Notes', 'Other work']);
  await expect(board.locator('.tf-question')).toHaveCount(2);
  const notes = board.getByRole('article', { name: 'Notes', exact: true });
  await expect(notes.locator('.tf-question')).toHaveCount(2);
  const heading = await notes.locator('.tb-row').boundingBox();
  const request = await notes.locator('.tf-question').first().boundingBox();
  expect(request!.y).toBeGreaterThanOrEqual(heading!.y + heading!.height);
  await expect(board.locator('.tf-question').first()).toContainText('Needs your decision');
  await expect(board.locator('.tf-question').last()).toContainText('Needs testing');
  await expect(board.locator('.tv-blocker')).toContainText('Waiting for team lead');
  await expect(board).not.toContainText('Internal review');
  await board.getByRole('button', { name: 'Give feedback' }).press('Enter');
  await expect(page.locator('.team-board-dialog')).toContainText('Retest on Edge');
  expect(commands).toEqual([]);
});

test('a phone opens the designated public revision and restores its exact row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const delivered = {
    ...team.tasks[0]!,
    status: 'done' as const,
    finalResult: { resultId: first.id, title: first.title, version: 1 },
  };
  const result = {
    ...first,
    version: 2,
    finalVersion: 1,
    title: 'Later report',
    summary: 'Follow-up',
    history: [first],
  };
  const questions = Array.from({ length: 6 }, (_, i) => ({
    ...published.tasks[0]!,
    id: 'ask' + i,
    title: 'Choice ' + i,
  }));
  const { commands } = await mount(page, {
    ...team,
    tasks: [...questions, delivered],
    results: [result],
  });
  const final = page.locator('.tv-delivery button[data-result-version="1"]');
  await expect(final).toHaveCount(0);
  await page.locator('.tv-closed').click();
  await expect(final).toContainText('Final result');
  await expect(page.locator('.tv-delivery button[data-result-version="2"]')).toHaveCount(0);
  await expect(page.locator('[data-finished] .tb-count')).toHaveCount(0);
  await final.scrollIntoViewIfNeeded();
  const top = (await final.boundingBox())!.y;
  await final.click();
  await expect(page.locator('.tb-summary')).toHaveText(first.summary);
  await expect
    .poll(() => commands)
    .toEqual([expect.objectContaining({ type: 'markRead', version: 1 })]);
  await page.keyboard.press('Escape');
  await expect(final).toBeFocused();
  await expect.poll(async () => Math.abs((await final.boundingBox())!.y - top)).toBeLessThan(2);
  expect(commands).toHaveLength(1);
});
