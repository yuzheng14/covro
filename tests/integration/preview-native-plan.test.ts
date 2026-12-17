import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { previewPlan } from '../../scripts/plan-preview-native.js';

const linux = ['ubuntu-latest'];
const edge = [...linux, 'windows-2022', 'windows-2025'];
const full = [...edge, 'macos-latest'];
const pull = { head: { sha: 'b'.repeat(40) }, base: { sha: 'a'.repeat(40), ref: 'main' } };
const event = { number: 2, pull_request: pull, repository: { default_branch: 'main' } };
const docs = ['docs/guide.md'];
const middle = { ...pull, stack: { size: 3, position: 2 } };
const top = { ...pull, stack: { size: 3, position: 3 } };

it('keeps Linux on ordinary and lower PRs but always exercises the native stack top', () => {
  expect(previewPlan(event, pull, docs).os).toEqual(linux);
  expect(previewPlan(event, middle, ['src/web/components/Conversation.tsx']).os).toEqual(linux);
  expect(previewPlan(event, top, docs).os).toEqual(full);
  expect(previewPlan({ ...event, pull_request: top }, middle, docs).os).toEqual(full);
});

it('handles draft → link → ready and falls back when membership or inputs are uncertain', () => {
  const branch = { ...pull, base: { ...pull.base, ref: 'lower' } };
  expect(previewPlan(event, { ...branch, draft: true }, docs).os).toEqual(linux);
  expect(previewPlan(event, branch, docs).os).toEqual(full);
  expect(previewPlan(event, { ...branch, stack: top.stack }, docs).os).toEqual(full);
  expect(previewPlan({ ...event, pull_request: middle }, pull, docs).os).toEqual(full);
  expect(previewPlan(event, { ...pull, stack: { position: 0, size: 2 } }, docs).os).toEqual(full);
  expect(previewPlan(event, { ...pull, head: { sha: 'different' } }, docs).os).toEqual(full);
  expect(previewPlan(event, { ...pull, base: { ...pull.base, sha: 'new' } }, docs).os).toEqual(
    full,
  );
  expect(previewPlan(event, middle, []).os).toEqual(full);
});

it.each([
  'bin/process-darwin.js',
  'bin/process-windows.ps1',
  'src/server/preview/discovery.ts',
  'src/server/projects.ts',
  'src/shared/validation.ts',
  'src/logging/logger.ts',
  'pnpm-lock.yaml',
  '.nvmrc',
  '.github/workflows/preview-native.yml',
  'scripts/verify-preview-native.ts',
  'tests/integration/preview-darwin-script.test.ts',
])('retains the full matrix for %s, even after other files', (path) => {
  expect(previewPlan(event, middle, [...docs, 'src/web/App.tsx', path]).os).toEqual(full);
});

it.each([
  'src/server/http.ts',
  'src/web/components/DevPreview.tsx',
  'src/web/components/dev-preview.css',
  'src/web/i18n/locales/ko/preview.json',
  'scripts/test-server.ts',
  'scripts/verify-preview-windows-ui.ts',
  'tests/fixtures/dev-preview-browser.ts',
  'tests/integration/preview-windows-worker.test.ts',
])('keeps both Windows Edge jobs for %s', (path) => {
  expect(previewPlan(event, middle, [...docs, path]).os).toEqual(edge);
});

it.each(['push', 'workflow_dispatch', 'pull_request'])(
  'defaults to full for %s without PR data',
  (name) => {
    const dir = mkdtempSync(join(tmpdir(), 'preview-plan-'));
    try {
      const output = join(dir, 'output');
      execFileSync(process.execPath, ['scripts/plan-preview-native.ts'], {
        env: {
          ...process.env,
          GITHUB_EVENT_NAME: name,
          GITHUB_OUTPUT: output,
          GITHUB_EVENT_PATH: join(dir, 'missing'),
        },
      });
      expect(readFileSync(output, 'utf8').trim()).toBe('os=' + JSON.stringify(full));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
