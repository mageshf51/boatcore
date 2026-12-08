// Maintainer helper: run after editing/formatting this release, before committing.
// Pass the commit the installed project was built from, not the new release commit.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
const base = process.argv[2];
if (!base || !/^[a-f0-9]{40}$/.test(base)) throw Error('Pass the 40-character base commit SHA.');
const list = (args) => execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean);
const paths = [
  ...new Set([
    ...list(['diff', '--name-only', '--diff-filter=ACM', '-z', base]),
    ...list(['ls-files', '--others', '--exclude-standard', '-z']),
  ]),
]
  .filter((p) => !p.startsWith('updates/'))
  .sort();
const files = paths.map((path) => {
  if (
    path
      .split('/')
      .some((p) => p.startsWith('.env') || ['node_modules', 'uploads', 'data', '.git'].includes(p))
  )
    throw Error(`Not a release source: ${path}`);
  let before = null;
  try {
    before = execFileSync('git', ['show', `${base}:${path}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    if (error.status !== 128) throw error;
  }
  const content = readFileSync(path);
  return { path, base: before, sha256: createHash('sha256').update(content).digest('hex') };
});
mkdirSync('updates', { recursive: true });
writeFileSync(
  'updates/pre-trip-paid-wages.json',
  JSON.stringify({ baseCommit: base, files }, null, 2) + '\n',
);
console.log(`Created the source update manifest for ${files.length} files.`);
