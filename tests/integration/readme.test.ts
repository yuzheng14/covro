import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { compatibilityMarkdown, verifyCompatibility } from '../../scripts/sync-compatibility.js';
import { verifyDatabaseContract } from '../../scripts/verify-database-contract.js';

const readmes = {
  'README.md': 'English',
  'README.zh-CN.md': '简体中文',
  'README.ja.md': '日本語',
  'README.ko.md': '한국어',
};

it.each(Object.keys(readmes))(
  '%s marks the current language and links to the other three',
  (file) => {
    const header = readFileSync(file, 'utf8').split('</p>')[0]!;
    for (const [target, language] of Object.entries(readmes)) {
      expect(header).toContain(
        file === target ? `<strong>${language}</strong>` : `<a href="${target}">${language}</a>`,
      );
    }
    expect(header.match(/<a /g)).toHaveLength(3);
  },
);

it.each(Object.keys(readmes))('%s links the MITNC-1.0 badge to its frozen version', (file) => {
  const text = readFileSync(file, 'utf8');
  expect(text).toContain(
    '<a href="https://github.com/the-shop/mitnc/blob/v1.0/LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-red.svg"',
  );
  expect(text).toMatch(/\[MIT \+ NO CLAUDE[^\]]*MITNC-1\.0[^\]]*\]\(LICENSE\)/);
  expect(text).toContain('[NOTICE](NOTICE)');
});

it('keeps npm first and the same shell commands in every translation', () => {
  const commands = (file: string) => readFileSync(file, 'utf8').match(/```sh\n[\s\S]*?```/g);
  const english = commands('README.md');
  expect(english).toHaveLength(2);
  expect(english?.[0]).toContain('npm install -g @covro/covro\ncovro');
  for (const file of Object.keys(readmes)) expect(commands(file)).toEqual(english);
});

it('localizes verified and unsupported versions and keeps release notes in English', () => {
  const manifest = {
    recommended: '1.2.1',
    verified: ['1.2.0', '1.2.1'],
    unsupported: [{ version: '1.1.0', reason: 'Missing method' }],
  };
  expect(compatibilityMarkdown(manifest)).toBe(
    'Recommended Codex CLI: **1.2.1**. Verified versions: `1.2.0`, `1.2.1`. Unsupported: `1.1.0`: Missing method.',
  );
  expect(compatibilityMarkdown(manifest, 'zh-Hans')).toContain(
    '明确不支持：`1.1.0`: Missing method',
  );
  expect(compatibilityMarkdown(manifest, 'ja')).toContain(
    '検証済みのバージョンは `1.2.0`、`1.2.1` です。サポート対象外：`1.1.0`: Missing method',
  );
  expect(compatibilityMarkdown(manifest, 'ko')).toContain(
    '검증된 버전은 `1.2.0`, `1.2.1`입니다. 지원하지 않는 버전: `1.1.0`: Missing method',
  );
});

function fixture(...extraFiles: string[]) {
  const root = mkdtempSync(join(tmpdir(), 'covro-readme-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const file of [...Object.keys(readmes), ...extraFiles]) {
    cpSync(file, join(root, file), { recursive: true });
  }
  return root;
}

it.each([...Object.keys(readmes), 'docs/compatibility.md'])(
  'detects stale Codex metadata in %s without writing and restores the localized block on sync',
  (file) => {
    const root = fixture('docs/compatibility.md', 'src/codex/protocol-version.json');
    const path = join(root, file);
    const original = readFileSync(path, 'utf8');
    const stale = original.replace('<!-- codex-compatibility:start -->', '$&\nstale');
    writeFileSync(path, stale);
    expect(() => verifyCompatibility(false, root)).toThrow(`${file} is stale`);
    expect(readFileSync(path, 'utf8')).toBe(stale);
    verifyCompatibility(true, root);
    expect(readFileSync(path, 'utf8')).toBe(original);
    verifyCompatibility(false, root);
  },
);

it.each(Object.keys(readmes))('rejects a stale DB Schema in %s', (file) => {
  const root = fixture('package.json', 'drizzle');
  verifyDatabaseContract(root);
  const path = join(root, file);
  const stale = readFileSync(path, 'utf8').replace(/DB Schema \*\*\d+\*\*/, 'DB Schema **0**');
  writeFileSync(path, stale);
  expect(() => verifyDatabaseContract(root)).toThrow(`${file} must declare the current DB Schema`);
});
