import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CODEX_COMPATIBILITY } from '../src/codex/compatibility.js';
import {
  codexCompatibilitySchema,
  type CodexCompatibilityManifest,
} from '../src/shared/codex-compatibility.js';
import { readmeLocales, type ReadmeLocale } from './readme-locales.js';

const compatibilityFiles = { ...readmeLocales, 'docs/compatibility.md': 'zh-Hans' } as const;

export function compatibilityMarkdown(metadata: unknown, locale: ReadmeLocale = 'en') {
  const manifest = codexCompatibilitySchema.parse(metadata);
  const recommended = `**${manifest.recommended}**`;
  const versions = manifest.verified
    .map((version) => `\`${version}\``)
    .join(locale === 'ja' ? '、' : ', ');
  const blocked = manifest.unsupported
    .map((entry) => `\`${entry.version}\`: ${entry.reason}`)
    .join('; ');
  switch (locale) {
    case 'en':
      return `Recommended Codex CLI: ${recommended}. Verified versions: ${versions}.${blocked ? ` Unsupported: ${blocked}.` : ''}`;
    case 'zh-Hans':
      return `推荐 Codex CLI：${recommended}。已验证版本：${versions}。${blocked ? `明确不支持：${blocked}。` : ''}`;
    case 'ja':
      return `Codex CLI は ${recommended} を推奨します。検証済みのバージョンは ${versions} です。${blocked ? `サポート対象外：${blocked}。` : ''}`;
    case 'ko':
      return `Codex CLI는 ${recommended} 버전을 권장합니다. 검증된 버전은 ${versions}입니다.${blocked ? ` 지원하지 않는 버전: ${blocked}.` : ''}`;
  }
}

export function compatibilityBlock(
  metadata: CodexCompatibilityManifest,
  locale: ReadmeLocale = 'en',
) {
  return `<!-- codex-compatibility:start -->\n\n${compatibilityMarkdown(metadata, locale)}\n\n<!-- codex-compatibility:end -->`;
}

export function verifyCompatibility(write = false, root = '.') {
  const protocol = JSON.parse(
    readFileSync(join(root, 'src/codex/protocol-version.json'), 'utf8'),
  ) as {
    version: string;
  };
  if (protocol.version !== `codex-cli ${CODEX_COMPATIBILITY.recommended}`)
    throw new Error('Recommended Codex must match the generated protocol baseline');
  for (const [filename, locale] of Object.entries(compatibilityFiles)) {
    const path = join(root, filename);
    const source = readFileSync(path, 'utf8');
    const pattern = /<!-- codex-compatibility:start -->[\s\S]*?<!-- codex-compatibility:end -->/g;
    const blocks = source.match(pattern);
    if (blocks?.length !== 1) throw new Error(`Expected one compatibility block in ${filename}`);
    const updated = source.replace(pattern, () => compatibilityBlock(CODEX_COMPATIBILITY, locale));
    if (source === updated) continue;
    if (!write) throw new Error(`${filename} is stale; run pnpm compat:sync`);
    writeFileSync(path, updated);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verifyCompatibility(!process.argv.includes('--check'));
}
