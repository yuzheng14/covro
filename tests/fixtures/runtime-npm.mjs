// Test-only npm protocol simulator; never downloads or installs external packages.
import process from 'node:process';
import { appendFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const metadata = process.env.COVRO_TEST_RELEASE_METADATA;
if (!metadata) throw new Error('Expected isolated runtime fixture metadata');
const args = process.argv.slice(2);
const prefix = process.env.npm_config_prefix;
if (args[0] === '--version') process.stdout.write('11.0.0\n');
else if (args[0] === 'prefix') process.stdout.write(prefix + '\n');
else if (args[0] === 'root') process.stdout.write(join(prefix, 'lib/node_modules') + '\n');
else if (args[0] === 'install') {
  const staged = join(args[args.indexOf('--prefix') + 1], 'lib/node_modules/@covro/covro');
  await mkdir(dirname(staged), { recursive: true });
  await cp(join(prefix, 'lib/node_modules/@covro/covro'), staged, {
    recursive: true,
    preserveSymlinks: true,
  });
  const publication = JSON.parse(await readFile(metadata, 'utf8'));
  const release = publication.versions
    ? publication.versions[args.at(-1).split('@').at(-1)]
    : publication;
  if (!release || args.at(-1) !== `${release.name}@${release.version}`)
    throw new Error('Unexpected isolated npm package selector');
  await writeFile(join(staged, 'package.json'), JSON.stringify(release));
  await writeFile(metadata + '.npm.json', JSON.stringify({ node: process.execPath, args }));
  await appendFile(metadata + '.installs', args.at(-1) + '\n');
  const after = await readFile(metadata + '.after-install').catch(() => undefined);
  if (after) await writeFile(metadata, after);
} else throw new Error('Unexpected fixture npm command');
