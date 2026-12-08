import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { applySourceUpdate, restoreSourceUpdate } from '../scripts/apply-source-update.mjs';
import { mergePackageLock } from '../scripts/merge-package-lock.mjs';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
test('dependency merge retains the newer audit patch and independent local changes, rejecting other conflicts', () => {
  const dependency = (version: string) => ({
    version,
    resolved: `https://registry.npmjs.org/cross-spawn/-/cross-spawn-${version}.tgz`,
    integrity: `test-${version}`,
    license: 'MIT',
  });
  const base = {
    packages: { 'node_modules/cross-spawn': dependency('7.0.6'), other: { version: '1' } },
  };
  const current = structuredClone(base),
    incoming = structuredClone(base);
  current.packages['node_modules/cross-spawn'] = dependency('7.1.1');
  incoming.packages['node_modules/cross-spawn'] = dependency('7.1.2');
  current.packages.other.version = '2';
  const merge = () =>
    JSON.parse(
      mergePackageLock(JSON.stringify(base), JSON.stringify(current), JSON.stringify(incoming)),
    );
  assert.equal(merge().packages['node_modules/cross-spawn'].version, '7.1.2');
  assert.equal(merge().packages.other.version, '2');
  incoming.packages.other.version = '3';
  assert.throws(merge, /Dependency lock conflict/);
});
async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'boatcore-source-test-'));
  const project = path.join(directory, 'project with spaces'),
    source = path.join(directory, 'release'),
    backup = path.join(directory, 'backup');
  for (const p of [
    'project with spaces/api/uploads',
    'release/updates',
    'release/shared',
    'project with spaces/shared',
  ])
    await mkdir(path.join(directory, p), { recursive: true });
  await writeFile(path.join(project, 'api/.env'), 'SQL_PASSWORD=private-test-sentinel');
  await writeFile(path.join(project, 'api/uploads/bill'), 'bill-sentinel');
  async function release(files: { path: string; base: string | null; next: string }[]) {
    for (const file of files) {
      await mkdir(path.dirname(path.join(source, file.path)), { recursive: true });
      await writeFile(path.join(source, file.path), file.next);
    }
    await writeFile(
      path.join(source, 'updates/pre-trip-paid-wages.json'),
      JSON.stringify({
        files: files.map(({ path, base, next }) => ({ path, base, sha256: hash(next) })),
      }),
    );
  }
  return { directory, project, source, backup, release };
}
test('source updater and rollback preserve private configuration, bill files and unrelated PWA assets', async () => {
  const f = await fixture();
  try {
    await writeFile(path.join(f.project, 'shared/old.ts'), 'old\r\n');
    await writeFile(path.join(f.project, 'shared/mobile.ts'), 'existing-mobile-fix');
    await f.release([
      { path: 'shared/old.ts', base: 'old\n', next: 'new\n' },
      { path: 'shared/new.ts', base: null, next: 'added\n' },
    ]);
    await applySourceUpdate(f.project, f.source, f.backup);
    assert.equal(await readFile(path.join(f.project, 'shared/old.ts'), 'utf8'), 'new\n');
    assert.equal(
      await readFile(path.join(f.project, 'api/.env'), 'utf8'),
      'SQL_PASSWORD=private-test-sentinel',
    );
    assert.equal(await readFile(path.join(f.project, 'api/uploads/bill'), 'utf8'), 'bill-sentinel');
    assert.equal(
      await readFile(path.join(f.project, 'shared/mobile.ts'), 'utf8'),
      'existing-mobile-fix',
    );
    await restoreSourceUpdate(f.project, f.backup);
    assert.equal(await readFile(path.join(f.project, 'shared/old.ts'), 'utf8'), 'old\r\n');
    await assert.rejects(access(path.join(f.project, 'shared/new.ts')));
  } finally {
    await rm(f.directory, { recursive: true, force: true });
  }
});
test('a conflicting or forbidden source change aborts before touching any project file', async () => {
  const f = await fixture();
  try {
    await writeFile(path.join(f.project, 'shared/old.ts'), 'unrelated custom implementation\n');
    await f.release([
      { path: 'shared/new.ts', base: null, next: 'new file\n' },
      { path: 'shared/old.ts', base: 'old\n', next: 'changed\n' },
    ]);
    await assert.rejects(applySourceUpdate(f.project, f.source, f.backup), /Source conflict/);
    await assert.rejects(access(path.join(f.project, 'shared/new.ts')));
    assert.equal(
      await readFile(path.join(f.project, 'shared/old.ts'), 'utf8'),
      'unrelated custom implementation\n',
    );
    await f.release([{ path: 'api/.env', base: null, next: 'invalid overwrite' }]);
    await assert.rejects(applySourceUpdate(f.project, f.source, f.backup), /non-source path/);
    assert.equal(
      await readFile(path.join(f.project, 'api/.env'), 'utf8'),
      'SQL_PASSWORD=private-test-sentinel',
    );
  } finally {
    await rm(f.directory, { recursive: true, force: true });
  }
});
test('source updater CLI handles project folders with spaces and repeated application', async () => {
  const f = await fixture();
  try {
    await f.release([{ path: 'shared/new.ts', base: null, next: 'updated\n' }]);
    const installer = fileURLToPath(new URL('../scripts/apply-source-update.mjs', import.meta.url));
    const result = spawnSync(
      process.execPath,
      [installer, 'apply', f.project, f.source, f.backup],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Updated 1 source files/);
    assert.equal(await readFile(path.join(f.project, 'shared/new.ts'), 'utf8'), 'updated\n');
    await applySourceUpdate(f.project, f.source, path.join(f.directory, 'second-backup'));
    assert.equal(await readFile(path.join(f.project, 'shared/new.ts'), 'utf8'), 'updated\n');
  } finally {
    await rm(f.directory, { recursive: true, force: true });
  }
});
