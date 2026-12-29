import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import postcss from 'postcss';
import valueParser from 'postcss-value-parser';

const tokenFile = 'src/web/components/ui/tokens.css';
const colorFunction = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|device-cmyk)$/i;
const lengthProperty =
  /^(?:margin|padding|border|outline|(?:row-|column-)?gap|(?:box|text)-shadow|font|line-height)(?:-|$)/;
const tokenName =
  /^--(?:space|font|line|weight|radius|size|control|card|shadow|motion|duration|focus)-/;
const fixedUnit = /^(?:px|rem|em|pt|pc|cm|mm|in|q)$/i;

function problem(prop: string, value: string, tokens: Set<string>): string | undefined {
  if (
    /(?:^color$|-color$|^background$|^fill$|^stroke$)/.test(prop) &&
    /^[a-z]+$/i.test(value) &&
    !/^(?:none|auto|inherit|initial|unset|revert|transparent|currentcolor)$/i.test(value)
  )
    return 'uses ' + value;
  let found: string | undefined;
  valueParser(value).walk((node) => {
    if (found) return false;
    if (node.type === 'function') {
      if (node.value.toLowerCase() === 'url') return false;
      if (colorFunction.test(node.value)) found = 'uses ' + node.value + '()';
      if (node.value === 'var') {
        const name = node.nodes[0]?.value ?? '';
        if (tokenName.test(name) && !tokens.has(name)) found = 'references unknown ' + name;
      }
    }
    if (node.type !== 'word') return;
    const word = node.value;
    if (/^#[\da-f]{3,8}$/i.test(word)) found = 'uses ' + word;
    const unit = valueParser.unit(word);
    if (!unit || Number(unit.number) === 0) return;
    if (/^m?s$/i.test(unit.unit)) found = 'uses ' + word;
    if ((lengthProperty.test(prop) || tokenName.test(prop)) && fixedUnit.test(unit.unit))
      found = 'uses ' + word;
    if (prop === 'line-height' && !unit.unit) found = 'uses ' + word;
  });
  return found;
}

// Intersect the hunk with the whole declaration, including continuation lines.
// A selector or comment change alone leaves legacy declarations untouched.
function checkCss(file: string, css: string, tokens: Set<string>, changed?: Set<number>) {
  const problems: string[] = [];
  postcss.parse(css, { from: file }).walkDecls((decl) => {
    const start = decl.source!.start!.line;
    const end = decl.source!.end!.line;
    if (changed) {
      let line = start;
      while (line <= end && !changed.has(line)) line++;
      if (line > end) return;
    }
    if (file === tokenFile && decl.prop.startsWith('--')) return;
    const violation = problem(decl.prop.toLowerCase(), decl.value, tokens);
    if (violation) problems.push(`${file}:${start}  ${decl.prop} ${violation}`);
  });
  return problems;
}

function addedLines(patch: string) {
  const lines = new Set<number>();
  for (const match of patch.matchAll(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(match[1]);
    const count = Number(match[2] ?? 1);
    for (let i = 0; i < count; i++) lines.add(start + i);
  }
  return lines;
}

export function checkUiStyles(base: string, cwd = '.') {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  const commit = git('rev-parse', '--verify', '--end-of-options', base + '^{commit}').trim();
  const pattern = 'src/web/*.css';
  const diff = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--find-renames=100%'];
  const tracked = git(...diff, '--name-only', '-z', '--diff-filter=AM', commit, '--', pattern);
  const untracked = git('ls-files', '--others', '--exclude-standard', '-z', '--', pattern);

  // Derived roles such as the inner radius are resolved on the component itself.
  const tokens = new Set<string>();
  for (const file of [tokenFile, 'src/web/components/ui/controls.css']) {
    postcss.parse(readFileSync(join(cwd, file), 'utf8')).walkDecls(/^--/, (decl) => {
      tokens.add(decl.prop);
    });
  }
  const problems: string[] = [];
  for (const file of tracked.split('\0').filter(Boolean)) {
    const patch = git(
      ...diff,
      '--unified=0',
      '--inter-hunk-context=0',
      commit,
      '--',
      ':(literal)' + file,
    );
    problems.push(
      ...checkCss(file, readFileSync(join(cwd, file), 'utf8'), tokens, addedLines(patch)),
    );
  }
  for (const file of untracked.split('\0').filter(Boolean)) {
    problems.push(...checkCss(file, readFileSync(join(cwd, file), 'utf8'), tokens));
  }
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = checkUiStyles(process.argv[2] ?? 'HEAD');
  if (problems.length) {
    console.error(problems.join('\n'));
    console.error('Use a design token. See docs/design-system.md.');
    process.exitCode = 1;
  }
}
