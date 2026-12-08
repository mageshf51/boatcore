import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, chmod } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

// Exercises Git switching, local PWA preservation and rollback in temporary repos.
// npm/systemctl/docker/curl are stubs: no real services or database are touched.
async function fixture() {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'boatcore-deployment-'));
  const project = path.join(directory, 'project'),
    bin = path.join(directory, 'bin'),
    privateRoot = path.join(directory, 'private');
  await mkdir(project);
  await mkdir(bin);
  async function file(name: string, value: string) {
    const target = path.join(project, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, value);
  }
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: project,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  git('init', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Deployment fixture');
  await file('.gitignore', 'api/.env\napi/uploads/\nnode_modules/\napp/.next/\n');
  await file('package.json', '{"name":"boatcore"}');
  await file('package-lock.json', '{"cross-spawn":"7.0.6"}\n');
  await file('app/src/app/layout.tsx', 'original-layout\n');
  await file('app/src/feature.ts', 'old-feature\n');
  git('add', '.');
  git('commit', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  await file('app/src/feature.ts', 'new-feature\n');
  await file('app/src/app/layout.tsx', 'private-mobile-layout\n');
  await file('package-lock.json', '{"cross-spawn":"7.1.1"}\n');
  await file(
    'database/004-pre-trip-expenses.sql',
    'CREATE OR ALTER VIEW dbo.TestReport AS SELECT 1 AS Value;\n',
  );
  await file(
    'scripts/merge-package-lock.mjs',
    await readFile(
      fileURLToPath(new URL('../scripts/merge-package-lock.mjs', import.meta.url)),
      'utf8',
    ),
  );
  git('add', '.');
  git('commit', '-m', 'new feature');
  const target = git('rev-parse', 'HEAD');
  execFileSync('git', ['clone', '--bare', project, path.join(directory, 'remote.git')], {
    stdio: 'ignore',
  });
  git('remote', 'add', 'origin', path.join(directory, 'remote.git'));
  git('reset', '--hard', base);
  await file('app/src/app/layout.tsx', 'private-mobile-layout\n');
  await file('package-lock.json', '{"cross-spawn":"7.1.1"}\n');
  await file('app/public/manifest.webmanifest', 'private-pwa-fixture');
  await file('app/src/lib/mobile-app-metadata.ts', 'private-metadata-fixture');
  await file('api/.env', 'DATA_MODE=sqlserver\nSQL_DATABASE=BoatCore\nSQL_HOST=127.0.0.1\n');
  await file('api/uploads/bill', 'existing-bill');
  await file('app/.next/marker', 'old-build');
  await file('node_modules/marker', 'old-modules');
  const commands: Record<string, string> = {
    sudo: '#!/bin/sh\nexec "$@"\n',
    systemctl: '#!/bin/sh\necho "systemctl $*" >> "$TEST_LOG"\n',
    docker: '#!/bin/sh\ncat > "$TEST_SQL"\necho "docker migration" >> "$TEST_LOG"\n',
    curl: '#!/bin/sh\nif [ "${FAIL_HEALTH:-}" = yes ]; then exit 22; fi\nprintf \'{"ok":true,"mode":"sqlserver"}\\n\'\n',
    npm: '#!/bin/sh\nif [ "$1" = ci ]; then mkdir -p node_modules; echo new-modules > node_modules/marker; fi\nif [ "$1" = run ] && [ "$2" = build ]; then\n if [ "${FAIL_BUILD:-}" = yes ]; then exit 9; fi\n mkdir -p app/.next; echo new-build > app/.next/marker\nfi\n',
  };
  for (const [name, value] of Object.entries(commands)) {
    const p = path.join(bin, name);
    await writeFile(p, value);
    await chmod(p, 0o755);
  }
  const deploy = fileURLToPath(new URL('../scripts/deploy-instabox.sh', import.meta.url));
  const run = (extra: Record<string, string> = {}) =>
    spawnSync('bash', [deploy], {
      cwd: project,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: bin + path.delimiter + process.env.PATH,
        BOATCORE_PROJECT_ROOT: project,
        BOATCORE_PRIVATE_ROOT: privateRoot,
        TEST_LOG: path.join(directory, 'services.log'),
        TEST_SQL: path.join(directory, 'migration.sql'),
        ...extra,
      },
    });
  return { directory, project, base, target, git, run };
}
for (const scenario of ['success', 'bundle-success', 'failed-build', 'failed-health'] as const) {
  test(
    `cloud deployment ${scenario} preserves private configuration, bills and PWA fixes`,
    { skip: process.platform === 'win32' },
    async () => {
      const f = await fixture();
      const successful = scenario === 'success' || scenario === 'bundle-success';
      try {
        const result = f.run(
          scenario === 'failed-build'
            ? { FAIL_BUILD: 'yes' }
            : scenario === 'failed-health'
              ? { FAIL_HEALTH: 'yes' }
              : scenario === 'bundle-success'
                ? { BOATCORE_TARGET_REF: f.target }
                : {},
        );
        assert.equal(result.status === 0, successful, result.stdout + '\n' + result.stderr);
        assert.equal(f.git('rev-parse', 'HEAD'), successful ? f.target : f.base);
        assert.equal(
          await readFile(path.join(f.project, 'app/src/app/layout.tsx'), 'utf8'),
          'private-mobile-layout\n',
        );
        assert.equal(
          await readFile(path.join(f.project, 'app/public/manifest.webmanifest'), 'utf8'),
          'private-pwa-fixture',
        );
        assert.equal(
          await readFile(path.join(f.project, 'api/uploads/bill'), 'utf8'),
          'existing-bill',
        );
        assert.match(
          await readFile(path.join(f.project, 'api/.env'), 'utf8'),
          /SQL_DATABASE=BoatCore/,
        );
        assert.match(await readFile(path.join(f.project, 'package-lock.json'), 'utf8'), /7\.1\.1/);
        assert.equal(
          (await readFile(path.join(f.project, 'app/.next/marker'), 'utf8')).trim(),
          successful ? 'new-build' : 'old-build',
        );
        assert.equal(
          (await readFile(path.join(f.project, 'node_modules/marker'), 'utf8')).trim(),
          successful ? 'new-modules' : 'old-modules',
        );
      } finally {
        await rm(f.directory, { recursive: true, force: true });
      }
    },
  );
}
