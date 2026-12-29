import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { checkUiStyles } from '../../scripts/check-ui-styles.js';

let cwd: string;
function git(...args: string[]) {
  execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd });
}
function write(name: string, css: string) {
  writeFileSync(join(cwd, 'src/web', name), css);
}

const legacy = `.existing {
  color: #123;
  padding: 19px;
  border:
    1px solid
    var(--border);
}
`;

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'covro-ui-styles-'));
  git('init', '--quiet');
  mkdirSync(join(cwd, 'src/web/components/ui'), { recursive: true });
  write('components/ui/tokens.css', ':root { --space-6: 6px; --border: #eee; }');
  write('components/ui/controls.css', '.ui-card { --card-inner-radius: var(--space-6); }');
  write('legacy.css', legacy);
  write('remove.css', '.removed { color: #fff }');
  git('add', '.');
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '--no-gpg-sign',
    '-qm',
    'test: seed CSS',
  );
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

it('limits checks to new and changed declarations, including continuation lines', () => {
  write('legacy.css', legacy.replace('var(--border)', 'currentColor'));
  git('add', 'src/web/legacy.css');
  rmSync(join(cwd, 'src/web/remove.css'));
  write('components/new view.css', '.row { gap: 6px; }');
  expect(checkUiStyles('HEAD', cwd)).toEqual([
    'src/web/legacy.css:4  border uses 1px',
    'src/web/components/new view.css:1  gap uses 6px',
  ]);
  write('legacy.css', legacy.replace('19px', 'var(--space-6)'));
  write('components/new view.css', '.row { gap: var(--space-6); }');
  expect(checkUiStyles('HEAD', cwd)).toEqual([]);
});

it('leaves an unchanged page alone when it is only renamed', () => {
  git('mv', 'src/web/legacy.css', 'src/web/components/renamed.css');
  expect(checkUiStyles('HEAD', cwd)).toEqual([]);
});

it('reports raw values and misspelled token references on added lines', () => {
  const violations = [
    'padding-inline: 0 12px',
    'column-gap: var(--space-6, .5rem)',
    'margin: calc(-1 * 2px)',
    'color: tomato',
    'background: light-dark(var(--border), rgb(0 0 0 / 10%))',
    'border: 0.1em solid var(--border)',
    'border-start-end-radius: 9px',
    'font-size: 12px',
    'line-height: 1.4',
    'box-shadow: 0 1px 3px currentColor',
    'transition: opacity .2s',
    'animation-duration: 120ms',
    'gap: var(--space-7)',
  ];
  write('components/form.css', '.field {\n' + violations.join(';\n') + '\n}');
  git('add', 'src/web/components/form.css');
  const errors = checkUiStyles('HEAD', cwd);
  expect(errors).toHaveLength(violations.length);
  violations.forEach((decl, i) => expect(errors[i]).toContain(`:${i + 2}  ${decl.split(':')[0]} `));
  expect(errors.at(-1)).toContain('unknown --space-7');
});

it('permits token definitions, responsive layout, zero, comments, strings and resources', () => {
  write('components/ui/tokens.css', ':root { --space-6: 6px; --control-radius: 8px; }');
  write(
    'legacy.css',
    legacy +
      `
    @media (max-width: 640px) {
      .row {
        /* migrated from 8px and #abcdef */
        width: min(620px, 100%);
        padding: 0 max(var(--space-6), env(safe-area-inset-bottom));
        gap: 0px;
        color: currentColor;
        border-top-left-radius: var(--card-inner-radius);
        border-radius: var(--control-radius);
        background: transparent url(#abc);
        transition: none;
        content: '#fff';
      }
    }
  `,
  );
  expect(checkUiStyles('HEAD', cwd)).toEqual([]);
});
