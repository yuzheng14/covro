import { expect, test, type Page } from '@playwright/test';
import { build } from 'vite';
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
  await dialog.getByRole('combobox').selectOption({ label: 'Editor · Unassigned · author' });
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
  const edit = page.getByRole('button', { name: /Edit task/ });
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Edit task' });
  await dialog.getByLabel('Status').selectOption('in_progress');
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
  await dialog.getByLabel('Assignee').selectOption('author');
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

test('opens only the original question, stops when the member becomes unavailable and clears drafts on team switch', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const source = { ...author, turnId: 'turn', itemId: 'question' };
  const waiting: Team = {
    ...team,
    tasks: [
      { ...team.tasks[0]!, status: 'blocked', waiting: { kind: 'user', reason: 'Cover?', source } },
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
        { ...waiting.tasks[0]!, waiting: { kind: 'user', reason: 'Cover?', source: location } },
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
  await page.getByRole('button', { name: /Edit task/ }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByText('Save')).toBeDisabled();
  await render(page, { ...team, id: 'other', tasks: [] });
  await expect(page.getByRole('dialog', { name: 'Edit task' })).toHaveCount(0);
  expect(commands).toEqual([]);
});
