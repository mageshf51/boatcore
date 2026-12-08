// Apply this release to an extracted Windows ZIP project without replacing its data.
// All source conflicts are detected before any project file is written.
import { readFile, writeFile, mkdir, copyFile, rm, lstat, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { mergePackageLock } from './merge-package-lock.mjs';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const normalize = (value) => value.toString('utf8').replaceAll('\r\n', '\n');
async function readOptional(file) {
  try {
    if (!(await lstat(file)).isFile()) throw Error(`Not a regular source file: ${file}`);
    return await readFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
function sourcePath(root, name) {
  if (
    name.includes('\\') ||
    path.posix.isAbsolute(name) ||
    name
      .split('/')
      .some(
        (p) =>
          p === '..' ||
          p.startsWith('.env') ||
          ['uploads', 'data', 'node_modules', '.git'].includes(p),
      )
  )
    throw Error(`Refusing non-source path: ${name}`);
  return path.join(root, ...name.split('/'));
}
export async function applySourceUpdate(project, source, backup) {
  const manifest = JSON.parse(
    await readFile(path.join(source, 'updates/pre-trip-paid-wages.json'), 'utf8'),
  );
  const plan = [];
  const temp = await mkdtemp(path.join(os.tmpdir(), 'boatcore-merge-'));
  try {
    for (const entry of manifest.files) {
      const current = await readOptional(sourcePath(project, entry.path));
      const next = await readFile(sourcePath(source, entry.path));
      if (hash(next) !== entry.sha256) throw Error(`Release checksum failed: ${entry.path}`);
      if (current && normalize(current) === normalize(next)) continue;
      let merged = next;
      if (
        current &&
        (entry.base === null || normalize(current) !== normalize(Buffer.from(entry.base)))
      ) {
        if (entry.base === null)
          throw Error(`An existing file conflicts with this release: ${entry.path}`);
        if (entry.path === 'package-lock.json') {
          merged = Buffer.from(
            mergePackageLock(entry.base, current.toString('utf8'), next.toString('utf8')),
          );
          plan.push({
            path: entry.path,
            existed: true,
            before: current,
            after: merged,
            afterHash: hash(merged),
          });
          continue;
        }
        await writeFile(path.join(temp, 'current'), normalize(current));
        await writeFile(path.join(temp, 'base'), entry.base);
        await writeFile(path.join(temp, 'new'), next);
        const result = spawnSync(
          'git',
          [
            'merge-file',
            '-p',
            path.join(temp, 'current'),
            path.join(temp, 'base'),
            path.join(temp, 'new'),
          ],
          { encoding: 'utf8', windowsHide: true },
        );
        if (result.error || result.status !== 0)
          throw Error(
            `Source conflict in ${entry.path}. Keep your files and resolve this file before updating${result.error ? ' (Git is needed for automatic merging)' : ''}.`,
          );
        merged = Buffer.from(result.stdout);
      }
      plan.push({
        path: entry.path,
        existed: current !== null,
        before: current,
        after: merged,
        afterHash: hash(merged),
      });
    }
    await mkdir(backup, { recursive: true });
    for (const item of plan) {
      if (item.existed) {
        const file = sourcePath(path.join(backup, 'before'), item.path);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, item.before);
      }
    }
    await writeFile(
      path.join(backup, 'plan.json'),
      JSON.stringify(
        plan.map(({ path, existed, afterHash }) => ({ path, existed, afterHash })),
        null,
        2,
      ),
    );
    for (const item of plan) {
      const file = sourcePath(project, item.path);
      const current = await readOptional(file);
      if (
        (current === null) !== (item.before === null) ||
        (current && hash(current) !== hash(item.before))
      )
        throw Error(`Source changed during update: ${item.path}`);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(`${file}.boatcore-update-tmp`, item.after);
      await rename(`${file}.boatcore-update-tmp`, file);
    }
    console.log(`Updated ${plan.length} source files. Code backup: ${backup}`);
  } catch (error) {
    if (await readOptional(path.join(backup, 'plan.json')))
      await restoreSourceUpdate(project, backup);
    throw error;
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
export async function restoreSourceUpdate(project, backup) {
  const plan = JSON.parse(await readFile(path.join(backup, 'plan.json'), 'utf8'));
  for (const item of plan) {
    const file = sourcePath(project, item.path),
      current = await readOptional(file);
    if (!current || hash(current) !== item.afterHash) continue;
    if (item.existed) await copyFile(sourcePath(path.join(backup, 'before'), item.path), file);
    else await rm(file);
  }
  console.log('Previous source files restored. Database and uploads were not changed.');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, project, source, backup] = process.argv.slice(2);
  if (action === 'apply' && project && source && backup)
    await applySourceUpdate(path.resolve(project), path.resolve(source), path.resolve(backup));
  else if (action === 'restore' && project && source)
    await restoreSourceUpdate(path.resolve(project), path.resolve(source));
  else
    throw Error(
      'Usage: node apply-source-update.mjs apply PROJECT RELEASE BACKUP | restore PROJECT BACKUP',
    );
}
