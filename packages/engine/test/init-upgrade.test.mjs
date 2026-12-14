import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { plainMarkdown } from '@maquinista-dev/manifold/render';
import {
  computeArchiveDigests,
  initSite,
  upgradeSite,
  validateBasePrefix,
  validateSiteOrigin,
  verifyCandidateArchive,
  verifyLockedArtifact,
} from '@maquinista-dev/manifold/tools';

const PKG_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');

function extractStaticImports(filePath, source) {
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const specifiers = [];
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require' &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return specifiers;
}

async function makeSyntheticArchive(workDir, name, { manifest, pins, extraFile }) {
  const stage = join(workDir, `stage-${name}`);
  const pkgDir = join(stage, 'package');
  await mkdir(pkgDir, { recursive: true });
  await writeFile(join(pkgDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(join(pkgDir, 'consumer-pins.json'), `${JSON.stringify(pins, null, 2)}\n`);
  if (extraFile) {
    await writeFile(join(pkgDir, extraFile.name), extraFile.content);
  }
  const tgzPath = join(workDir, `${name}.tgz`);
  execFileSync('tar', ['-czf', tgzPath, '-C', stage, 'package']);
  const bytes = await readFile(tgzPath);
  return { tgzPath, bytes, digests: computeArchiveDigests(bytes) };
}

test('consumer-pins.json includes generated recipes and init.ts has zero hardcoded versions', async () => {
  const pins = JSON.parse(await readFile(join(PKG_ROOT, 'consumer-pins.json'), 'utf8'));
  assert.ok(pins.recipes?.check?.['@astrojs/check'], 'missing recipes.check.@astrojs/check');
  assert.ok(pins.recipes?.check?.typescript, 'missing recipes.check.typescript');
  assert.ok(pins.recipes?.math?.katex, 'missing recipes.math.katex');
  assert.ok(pins.recipes?.math?.['rehype-katex'], 'missing recipes.math.rehype-katex');

  const initSource = await readFile(join(PKG_ROOT, 'src', 'tools', 'init.ts'), 'utf8');
  for (const version of [
    pins.manifold,
    pins.resolver,
    ...Object.values(pins.peers),
    ...Object.values(pins.proven),
    ...Object.values(pins.recipes.check),
    ...Object.values(pins.recipes.math),
  ]) {
    assert.ok(
      !initSource.includes(version),
      `packages/engine/src/tools/init.ts must not hardcode dependency version ${JSON.stringify(version)}`,
    );
  }
});

test('dist/cli.js and dist/tools/init.js static import graph uses Node built-ins only', async () => {
  const visited = new Set();
  const queue = [
    join(PKG_ROOT, 'dist', 'cli.js'),
    join(PKG_ROOT, 'dist', 'tools', 'init.js'),
  ];
  while (queue.length > 0) {
    const file = queue.shift();
    if (visited.has(file)) continue;
    visited.add(file);
    const source = await readFile(file, 'utf8');
    for (const spec of extractStaticImports(file, source)) {
      if (spec.startsWith('node:')) continue;
      if (spec.startsWith('.')) {
        queue.push(resolve(dirname(file), spec));
        continue;
      }
      assert.fail(`${file} statically imports non-built-in module ${JSON.stringify(spec)}`);
    }
  }
  assert.ok(visited.size >= 2);
});

test('validateSiteOrigin and validateBasePrefix enforce strict origin and non-percent-escaped prefix rules', () => {
  assert.equal(validateSiteOrigin('https://docs.example'), 'https://docs.example');
  assert.equal(validateSiteOrigin('http://localhost:4321/'), 'http://localhost:4321');
  assert.throws(() => validateSiteOrigin('not-a-url'), /not an absolute URL/);
  assert.throws(() => validateSiteOrigin('ftp://docs.example'), /not an http\(s\) origin/);
  assert.throws(() => validateSiteOrigin('https://docs.example/subpath'), /not a bare origin/);
  assert.throws(() => validateSiteOrigin('https://user@docs.example'), /not a bare origin/);

  assert.equal(validateBasePrefix(undefined), '/');
  assert.equal(validateBasePrefix(''), '/');
  assert.equal(validateBasePrefix('/'), '/');
  assert.equal(validateBasePrefix('/kestrel'), '/kestrel');
  assert.equal(validateBasePrefix('/kestrel/'), '/kestrel');
  assert.throws(() => validateBasePrefix('kestrel'), /does not start with "\/"/);
  assert.throws(() => validateBasePrefix('//evil.example'), /protocol-relative/);
  assert.throws(() => validateBasePrefix('/café'), /percent-escape/);
  assert.throws(() => validateBasePrefix('/a%24b'), /percent-escape/);
  assert.throws(() => validateBasePrefix('/a/../b'), /dot segment/);
  assert.throws(() => validateBasePrefix('/a b'), /whitespace/);
});

test('initSite refuses non-empty directories, bad inputs, and inconsistent archives without leaving partial files', async () => {
  const work = await mkdtemp(join(tmpdir(), 'manifold-init-unit-'));
  try {
    const pkg = JSON.parse(await readFile(join(PKG_ROOT, 'package.json'), 'utf8'));
    const pins = JSON.parse(await readFile(join(PKG_ROOT, 'consumer-pins.json'), 'utf8'));

    // Non-empty target directory refused unless --force.
    const nonEmpty = join(work, 'non-empty');
    await mkdir(nonEmpty);
    await writeFile(join(nonEmpty, 'keep.txt'), 'keep\n');
    await assert.rejects(
      initSite({ dir: nonEmpty }),
      /not empty.*--force/,
    );
    assert.equal(await readFile(join(nonEmpty, 'keep.txt'), 'utf8'), 'keep\n');
    assert.equal(existsSync(join(nonEmpty, 'package.json')), false);

    // Invalid site, percent-escaped base, invalid theme, missing archive create zero files.
    const badSiteDir = join(work, 'bad-site');
    await assert.rejects(initSite({ dir: badSiteDir, site: 'https://docs.example/sub' }), /bare origin/);
    assert.equal(existsSync(badSiteDir), false);

    const badBaseDir = join(work, 'bad-base');
    await assert.rejects(initSite({ dir: badBaseDir, base: '/café' }), /percent-escape/);
    assert.equal(existsSync(badBaseDir), false);

    const badThemeDir = join(work, 'bad-theme');
    await assert.rejects(initSite({ dir: badThemeDir, theme: 'unknown' }), /unsupported --theme/);
    assert.equal(existsSync(badThemeDir), false);

    const missingArchiveDir = join(work, 'missing-archive');
    await assert.rejects(initSite({ dir: missingArchiveDir, archive: join(work, 'nope.tgz') }), /does not exist/);
    assert.equal(existsSync(missingArchiveDir), false);

    // Omitting --archive on the private archive-distributed package fails before creating target directory,
    // and both top-level --help and `init --help` advertise --archive as required.
    const omittedArchiveDir = join(work, 'omitted-archive');
    await assert.rejects(initSite({ dir: omittedArchiveDir }), /requires --archive/);
    assert.equal(existsSync(omittedArchiveDir), false);
    const cliPath = join(PKG_ROOT, 'dist', 'cli.js');
    const topHelp = execFileSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8' });
    const initHelp = execFileSync(process.execPath, [cliPath, 'init', '--help'], { encoding: 'utf8' });
    assert.match(topHelp, /manifold init <dir> --archive <path\.tgz>/);
    assert.match(initHelp, /manifold init <dir> --archive <path\.tgz>/);

    // Inconsistent archive (consumer-pins.json disagrees with package.json) refused before any write.
    const brokenArchive = await makeSyntheticArchive(work, 'broken-pins', {
      manifest: {
        name: pkg.name,
        version: pkg.version,
        private: true,
        engines: pkg.engines,
        peerDependencies: pkg.peerDependencies,
      },
      pins: { ...pins, peers: { ...pins.peers, astro: '9.9.9' } },
    });
    const brokenDir = join(work, 'broken-target');
    await assert.rejects(
      initSite({ dir: brokenDir, archive: brokenArchive.tgzPath }),
      /peers disagree/,
    );
    assert.equal(existsSync(brokenDir), false);

    // Clean init produces relative file: locator and zero credentials/internal URLs.
    const validArchive = await makeSyntheticArchive(work, 'valid', {
      manifest: {
        name: pkg.name,
        version: pkg.version,
        private: true,
        engines: pkg.engines,
        peerDependencies: pkg.peerDependencies,
      },
      pins,
    });
    const goodDir = join(work, 'docs-site');
    const result = await initSite({ dir: goodDir, archive: validArchive.tgzPath, theme: 'ledger', math: true });
    assert.equal(result.manifoldLocator, 'file:../valid.tgz');
    assert.equal(existsSync(join(goodDir, '.npmrc')), false);
    const pkgText = await readFile(join(goodDir, 'package.json'), 'utf8');
    const wsText = await readFile(join(goodDir, 'pnpm-workspace.yaml'), 'utf8');
    assert.ok(!pkgText.includes(':registry=') && !pkgText.includes('_authToken'));
    assert.ok(!wsText.includes(':registry=') && !wsText.includes('_authToken'));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('verifyCandidateArchive and upgradeSite enforce digest verification, dry-run, artifact binding, and exact rollback', async () => {
  const work = await mkdtemp(join(tmpdir(), 'manifold-upgrade-unit-'));
  try {
    const pkg = JSON.parse(await readFile(join(PKG_ROOT, 'package.json'), 'utf8'));
    const pins = JSON.parse(await readFile(join(PKG_ROOT, 'consumer-pins.json'), 'utf8'));

    const archiveDir = join(work, 'bundle');
    await mkdir(archiveDir);
    const archiveA = await makeSyntheticArchive(archiveDir, 'maquinista-dev-manifold-0.4.0', {
      manifest: {
        name: pkg.name,
        version: pkg.version,
        private: true,
        engines: pkg.engines,
        peerDependencies: pkg.peerDependencies,
      },
      pins,
      extraFile: { name: 'README.md', content: 'archive A\n' },
    });

    // 1. Archive with no trusted digest or sidecars fails before touching consumer.
    await assert.rejects(
      verifyCandidateArchive({ archive: archiveA.tgzPath }),
      /refusing unverified candidate archive/,
    );

    // 2. Tampered SHA256SUMS sidecar fails closed.
    await writeFile(join(archiveDir, 'SHA256SUMS'), `${'0'.repeat(64)}  maquinista-dev-manifold-0.4.0.tgz\n`);
    await assert.rejects(
      verifyCandidateArchive({ archive: archiveA.tgzPath }),
      /SHA256SUMS disagrees/,
    );

    // 3. Valid sidecars pass verification.
    await writeFile(join(archiveDir, 'SHA256SUMS'), `${archiveA.digests.sha256}  maquinista-dev-manifold-0.4.0.tgz\n`);
    await writeFile(join(archiveDir, 'SHA512SUMS'), `${archiveA.digests.sha512Hex}  maquinista-dev-manifold-0.4.0.tgz\n`);
    const verified = await verifyCandidateArchive({ archive: archiveA.tgzPath });
    assert.equal(verified.digests.sha256, archiveA.digests.sha256);
    assert.deepEqual(verified.digestSources, ['SHA256SUMS', 'SHA512SUMS']);

    // 4. Dry-run leaves consumer untouched.
    const consumer = join(work, 'consumer');
    await mkdir(consumer);
    const staleManifest = `${JSON.stringify({
      name: 'stale-consumer',
      version: '0.0.0',
      private: true,
      packageManager: 'pnpm@10.0.0',
      engines: { node: '>=20.0.0' },
      dependencies: {
        '@maquinista-dev/manifold': '0.3.0',
        astro: '7.3.0',
        '@mdx-js/mdx': '3.0.0',
        'remark-math': '5.0.0',
        '@astrojs/markdown-remark': '7.2.0',
      },
    }, null, 2)}\n`;
    await writeFile(join(consumer, 'package.json'), staleManifest);

    const dry = await upgradeSite({ root: consumer, archive: archiveA.tgzPath, dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.resolved, false);
    assert.ok(dry.changes.some((c) => c.name === '@maquinista-dev/manifold' && c.to === 'file:../bundle/maquinista-dev-manifold-0.4.0.tgz'));
    assert.ok(dry.changes.some((c) => c.name === 'astro' && c.to === pins.peers.astro));
    assert.ok(dry.changes.some((c) => c.name === '@astrojs/markdown-remark' && c.to === pins.proven['@astrojs/markdown-remark']));
    assert.ok(dry.changes.some((c) => c.name === 'packageManager' && c.to === pins.resolver));
    assert.ok(dry.changes.some((c) => c.name === 'node' && c.to === pkg.engines.node));
    assert.equal(await readFile(join(consumer, 'package.json'), 'utf8'), staleManifest);
    assert.equal(existsSync(join(consumer, 'pnpm-lock.yaml')), false);

    // 5. Rollback when pnpm-lock.yaml was originally ABSENT: removes created lockfile and restores package.json.
    await assert.rejects(
      upgradeSite({
        root: consumer,
        archive: archiveA.tgzPath,
        runResolve: async (dir) => {
          await writeFile(join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: "9.0"\nsettings: {}\nimporters:\n  .:\n    dependencies: {}\n');
        },
      }),
      /missing in the lock/,
    );
    assert.equal(await readFile(join(consumer, 'package.json'), 'utf8'), staleManifest);
    assert.equal(existsSync(join(consumer, 'pnpm-lock.yaml')), false);

    // 6. Rollback when pnpm-lock.yaml previously EXISTED: restores both files byte-for-byte.
    const originalLock = '# original lockfile bytes\nlockfileVersion: "9.0"\n';
    await writeFile(join(consumer, 'pnpm-lock.yaml'), originalLock);
    await assert.rejects(
      upgradeSite({
        root: consumer,
        archive: archiveA.tgzPath,
        runResolve: async (dir) => {
          await writeFile(join(dir, 'pnpm-lock.yaml'), 'mutated-lock-content\n');
          throw new Error('simulated resolver failure');
        },
      }),
      /simulated resolver failure/,
    );
    assert.equal(await readFile(join(consumer, 'package.json'), 'utf8'), staleManifest);
    assert.equal(await readFile(join(consumer, 'pnpm-lock.yaml'), 'utf8'), originalLock);

    // 7. Same-version second archive with different SHA-512 fails verifyLockedArtifact closed.
    const archiveB = await makeSyntheticArchive(work, 'maquinista-dev-manifold-0.4.0-alt', {
      manifest: {
        name: pkg.name,
        version: pkg.version,
        private: true,
        engines: pkg.engines,
        peerDependencies: pkg.peerDependencies,
      },
      pins,
      extraFile: { name: 'README.md', content: 'archive B (same version, different bytes)\n' },
    });
    assert.notEqual(archiveA.digests.integrity, archiveB.digests.integrity);

    const lockPointingAtA = {
      lockfileVersion: '9.0',
      settings: {},
      importers: {
        '.': {
          dependencies: {
            '@maquinista-dev/manifold': {
              specifier: 'file:../maquinista-dev-manifold-0.4.0-alt.tgz',
              version: 'file:../maquinista-dev-manifold-0.4.0-alt.tgz',
            },
          },
        },
      },
      packages: {
        '@maquinista-dev/manifold@file:../maquinista-dev-manifold-0.4.0-alt.tgz': {
          version: pkg.version,
          resolution: {
            tarball: 'file:../maquinista-dev-manifold-0.4.0-alt.tgz',
            integrity: archiveA.digests.integrity,
          },
        },
      },
      snapshots: {
        '@maquinista-dev/manifold@file:../maquinista-dev-manifold-0.4.0-alt.tgz': {},
      },
    };
    assert.throws(
      () =>
        verifyLockedArtifact({
          dir: consumer,
          lock: lockPointingAtA,
          packageName: '@maquinista-dev/manifold',
          expectedSpecifier: 'file:../maquinista-dev-manifold-0.4.0-alt.tgz',
          expectedArchivePath: archiveB.tgzPath,
          expectedVersion: pkg.version,
          expectedIntegrity: archiveB.digests.integrity,
        }),
      /lockfile integrity.*differs from verified archive SHA-512/,
    );

    // 8. CLI rejects --spec override with exit code 2 before touching consumer.
    const cliPath = join(PKG_ROOT, 'dist', 'cli.js');
    let cliExit = 0;
    let cliStderr = '';
    try {
      execFileSync(process.execPath, [cliPath, 'upgrade', archiveA.tgzPath, '--root', consumer, '--spec', '0.4.0'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      cliExit = error.status;
      cliStderr = error.stderr;
    }
    assert.equal(cliExit, 2);
    assert.match(cliStderr, /--spec/);
    assert.equal(await readFile(join(consumer, 'package.json'), 'utf8'), staleManifest);

    // 9. Refuses nested workspace package and unsupported lockfile layouts BEFORE writing any file.
    const wsRoot = join(work, 'monorepo');
    const wsDocs = join(wsRoot, 'sites', 'docs');
    await mkdir(wsDocs, { recursive: true });
    const sharedLockBytes = Buffer.from('# shared workspace lockfile sentinel\nlockfileVersion: "9.0"\n');
    await writeFile(join(wsRoot, 'pnpm-workspace.yaml'), "packages:\n  - 'sites/*'\n");
    await writeFile(join(wsRoot, 'pnpm-lock.yaml'), sharedLockBytes);
    await writeFile(join(wsDocs, 'package.json'), staleManifest);

    let resolverCalled = false;
    await assert.rejects(
      upgradeSite({
        root: wsDocs,
        archive: archiveA.tgzPath,
        runResolve: async () => {
          resolverCalled = true;
        },
      }),
      /ancestor pnpm workspace manifest/,
    );
    assert.equal(resolverCalled, false, 'workspace layout check must refuse before invoking resolver');
    assert.equal(await readFile(join(wsDocs, 'package.json'), 'utf8'), staleManifest);
    assert.ok((await readFile(join(wsRoot, 'pnpm-lock.yaml'))).equals(sharedLockBytes));
    assert.equal(existsSync(join(wsDocs, 'pnpm-lock.yaml')), false);

    // 9b. Refuses workspace root declaring `packages:` and redirected/disabled lockfile configs.
    const multiRoot = join(work, 'multi-root');
    await mkdir(multiRoot, { recursive: true });
    await writeFile(join(multiRoot, 'package.json'), staleManifest);
    await writeFile(join(multiRoot, 'pnpm-workspace.yaml'), "packages:\n  - 'sites/*'\n");
    await assert.rejects(
      upgradeSite({ root: multiRoot, archive: archiveA.tgzPath, dryRun: true }),
      /declares workspace packages/,
    );

    const redirectedDir = join(work, 'redirected-lock');
    await mkdir(redirectedDir, { recursive: true });
    await writeFile(join(redirectedDir, 'package.json'), staleManifest);
    await writeFile(join(redirectedDir, 'pnpm-workspace.yaml'), 'lockfileDir: ..\n');
    await assert.rejects(
      upgradeSite({ root: redirectedDir, archive: archiveA.tgzPath, dryRun: true }),
      /lockfileDir/,
    );

    const npmrcRedirectDir = join(work, 'npmrc-redirect');
    await mkdir(npmrcRedirectDir, { recursive: true });
    await writeFile(join(npmrcRedirectDir, 'package.json'), staleManifest);
    await writeFile(join(npmrcRedirectDir, '.npmrc'), 'lockfile-dir=..\n');
    await assert.rejects(
      upgradeSite({ root: npmrcRedirectDir, archive: archiveA.tgzPath, dryRun: true }),
      /redirects lockfile-dir/,
    );

    await assert.rejects(
      upgradeSite({
        root: consumer,
        archive: archiveA.tgzPath,
        env: { ...process.env, npm_config_lockfile_dir: work },
        dryRun: true,
      }),
      /redirects lockfile outside/,
    );

    const branchLockDir = join(work, 'branch-lockfile');
    await mkdir(branchLockDir, { recursive: true });
    await writeFile(join(branchLockDir, 'package.json'), staleManifest);
    await writeFile(join(branchLockDir, 'pnpm-workspace.yaml'), 'gitBranchLockfile: true\n');
    await assert.rejects(
      upgradeSite({ root: branchLockDir, archive: archiveA.tgzPath, dryRun: true }),
      /branch lockfiles/,
    );

    const npmrcBranchLockDir = join(work, 'npmrc-branch-lock');
    await mkdir(npmrcBranchLockDir, { recursive: true });
    await writeFile(join(npmrcBranchLockDir, 'package.json'), staleManifest);
    await writeFile(join(npmrcBranchLockDir, '.npmrc'), 'git-branch-lockfile=true\n');
    await assert.rejects(
      upgradeSite({ root: npmrcBranchLockDir, archive: archiveA.tgzPath, dryRun: true }),
      /branch lockfiles/,
    );

    await assert.rejects(
      upgradeSite({
        root: consumer,
        archive: archiveA.tgzPath,
        env: { ...process.env, npm_config_git_branch_lockfile: 'true' },
        dryRun: true,
      }),
      /branch lockfiles/,
    );

    await assert.rejects(
      upgradeSite({
        root: consumer,
        archive: archiveA.tgzPath,
        env: { ...process.env, PNPM_CONFIG_GIT_BRANCH_LOCKFILE: 'true' },
        dryRun: true,
      }),
      /branch lockfiles/,
    );

    await assert.rejects(
      upgradeSite({
        root: consumer,
        archive: archiveA.tgzPath,
        env: { ...process.env, PNPM_CONFIG_LOCKFILE_DIR: work },
        dryRun: true,
      }),
      /redirects lockfile outside/,
    );

    const mergeBranchDir = join(work, 'merge-branch-lockfile');
    await mkdir(mergeBranchDir, { recursive: true });
    await writeFile(join(mergeBranchDir, 'package.json'), staleManifest);
    await writeFile(
      join(mergeBranchDir, 'pnpm-workspace.yaml'),
      "mergeGitBranchLockfilesBranchPattern:\n  - 'docs-*'\n",
    );
    await assert.rejects(
      upgradeSite({ root: mergeBranchDir, archive: archiveA.tgzPath, dryRun: true }),
      /branch-lockfile merging/,
    );

    await assert.rejects(
      upgradeSite({
        root: consumer,
        archive: archiveA.tgzPath,
        env: { ...process.env, PNPM_CONFIG_MERGE_GIT_BRANCH_LOCKFILES: 'true' },
        dryRun: true,
      }),
      /branch-lockfile merging/,
    );

    // 10. Updates exact peers in their existing dependency section and removes stale duplicates.
    const devPeerConsumer = join(work, 'dev-peer-consumer');
    await mkdir(devPeerConsumer, { recursive: true });
    await writeFile(
      join(devPeerConsumer, 'package.json'),
      `${JSON.stringify({
        name: 'dev-peer-site',
        version: '0.0.0',
        private: true,
        dependencies: {
          '@maquinista-dev/manifold': '0.3.0',
          '@mdx-js/mdx': '3.0.0',
        },
        devDependencies: {
          astro: '7.3.0',
          '@mdx-js/mdx': '3.0.0',
          'remark-math': '5.0.0',
        },
      }, null, 2)}\n`,
    );
    const devPlan = await upgradeSite({
      root: devPeerConsumer,
      archive: archiveA.tgzPath,
      noResolve: true,
    });
    const devUpdated = JSON.parse(await readFile(join(devPeerConsumer, 'package.json'), 'utf8'));
    assert.equal(devUpdated.dependencies.astro, undefined, 'astro must stay in devDependencies, not duplicate into dependencies');
    assert.equal(devUpdated.devDependencies.astro, pins.peers.astro);
    assert.equal(devUpdated.dependencies['@mdx-js/mdx'], pins.peers['@mdx-js/mdx']);
    assert.equal(devUpdated.devDependencies['@mdx-js/mdx'], undefined, 'duplicate @mdx-js/mdx in devDependencies must be removed');
    assert.equal(devUpdated.dependencies['remark-math'], undefined);
    assert.equal(devUpdated.devDependencies['remark-math'], pins.peers['remark-math']);
    assert.ok(devPlan.changes.some((c) => c.field === 'devDependencies' && c.name === 'astro' && c.to === pins.peers.astro));
    assert.ok(devPlan.changes.some((c) => c.field === 'devDependencies' && c.name === '@mdx-js/mdx' && c.to === '(removed duplicate)'));

    // 11. Refuses resolution when active pnpm version disagrees with archive's declared resolver.
    const fakeBin = join(work, 'fake-pnpm-bin');
    await mkdir(fakeBin, { recursive: true });
    const shimLog = join(work, 'fake-pnpm.log');
    const fakePnpm = join(fakeBin, 'pnpm');
    await writeFile(
      fakePnpm,
      `#!/bin/sh\necho "$@" >> ${JSON.stringify(shimLog)}\nif [ "$1" = "--version" ]; then echo "10.27.0"; exit 0; fi\nexit 99\n`,
    );
    await chmod(fakePnpm, 0o755);

    const noPmConsumer = join(work, 'no-pm-consumer');
    await mkdir(noPmConsumer, { recursive: true });
    const noPmManifest = `${JSON.stringify({
      name: 'no-pm-site',
      version: '0.0.0',
      private: true,
      dependencies: {
        '@maquinista-dev/manifold': '0.3.0',
        astro: '7.3.0',
        '@mdx-js/mdx': '3.0.0',
        'remark-math': '5.0.0',
      },
    }, null, 2)}\n`;
    const noPmLock = Buffer.from('# existing lockfile before resolver mismatch\nlockfileVersion: "9.0"\n');
    await writeFile(join(noPmConsumer, 'package.json'), noPmManifest);
    await writeFile(join(noPmConsumer, 'pnpm-lock.yaml'), noPmLock);

    await assert.rejects(
      upgradeSite({
        root: noPmConsumer,
        archive: archiveA.tgzPath,
        env: { ...process.env, PATH: `${fakeBin}:${process.env.PATH ?? ''}` },
      }),
      /refusing to resolve with pnpm@10\.27\.0.*requires pnpm@12\.28\.0/,
    );
    assert.equal(await readFile(join(noPmConsumer, 'package.json'), 'utf8'), noPmManifest);
    assert.ok((await readFile(join(noPmConsumer, 'pnpm-lock.yaml'))).equals(noPmLock));
    assert.equal((await readFile(shimLog, 'utf8')).trim(), '--version', 'must not invoke pnpm install on version mismatch');
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('initSite escapes MDX-sensitive --title in generated guide prose and rejects multiline titles', async () => {
  const work = await mkdtemp(join(tmpdir(), 'manifold-init-title-'));
  try {
    const pkg = JSON.parse(await readFile(join(PKG_ROOT, 'package.json'), 'utf8'));
    const pins = JSON.parse(await readFile(join(PKG_ROOT, 'consumer-pins.json'), 'utf8'));
    const archive = await makeSyntheticArchive(work, 'maquinista-dev-manifold-0.4.0', {
      manifest: {
        name: pkg.name,
        version: pkg.version,
        private: true,
        engines: pkg.engines,
        peerDependencies: pkg.peerDependencies,
      },
      pins,
    });

    const trickyTitle = 'API {Reference} <v2> & $100 *bold* _it_ `code` [ok] \\path';
    const outDir = join(work, 'site-tricky');
    await initSite({
      dir: outDir,
      archive: archive.tgzPath,
      title: trickyTitle,
      site: 'https://docs.example',
    });

    const siteTs = await readFile(join(outDir, 'src/site.ts'), 'utf8');
    assert.ok(siteTs.includes(`title: ${JSON.stringify(trickyTitle)}`), 'src/site.ts should preserve exact title');

    const guideMdx = await readFile(join(outDir, 'src/content/guides/getting-started.mdx'), 'utf8');
    const body = guideMdx.replace(/^---[\s\S]*?---\n/, '');
    const flattened = plainMarkdown(
      body,
      { Note: { textFallback: ({ title, note }) => `${title}: ${note}`, htmlFallback: null, feedElement: 'aside' } },
      'getting-started.mdx',
    );
    assert.ok(flattened.includes('Welcome to API \\{Reference\\}'), `unexpected flattened output:\n${flattened}`);

    await assert.rejects(
      initSite({
        dir: join(work, 'site-multiline'),
        archive: archive.tgzPath,
        title: 'Line 1\nLine 2',
      }),
      /single line/,
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
