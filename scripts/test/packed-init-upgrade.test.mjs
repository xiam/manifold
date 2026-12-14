import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readBuild } from '../lib/compare-builds.mjs';
import { archiveDigests } from '../lib/package-archive.mjs';
import {
  ISOLATED_NPMRC,
  assertOutsideRepository,
  consumerEnv,
  makeWorkRoot,
  packManifold,
} from '../lib/packed-consumer.mjs';
import { checkStandaloneGraph, readPnpmLock, selectedPackage } from '../lib/pnpm-lock.mjs';
import { prefixedBuildFindings } from '../lib/site-prefix.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ORIGIN = 'https://cleanroom-docs.example';
const PREFIX = '/kestrel';

async function runCmd(command, args, { cwd, env }) {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      cwd,
      env,
      maxBuffer: 64 * 1024 * 1024,
    });
    return { ok: true, code: 0, output: `${stdout}${stderr}` };
  } catch (error) {
    const err = error;
    return {
      ok: false,
      code: typeof err.code === 'number' ? err.code : 1,
      output: `${err.stdout ?? ''}${err.stderr ?? ''}${err.message ? `\n${err.message}` : ''}`,
    };
  }
}

function cleanroomEnv(workRoot, npmrcFile) {
  return {
    ...consumerEnv(process.env, REPO_ROOT),
    PNPM_CONFIG_HOME: join(workRoot, '.pnpm-config'),
    PNPM_CONFIG_CACHE_DIR: join(workRoot, '.pnpm-cache'),
    PNPM_CONFIG_STATE_DIR: join(workRoot, '.pnpm-state'),
    PNPM_HOME: join(workRoot, '.pnpm-home'),
    PNPM_CONFIG_STORE_DIR: join(workRoot, '.pnpm-store'),
    PNPM_CONFIG_NPMRC_AUTH_FILE: npmrcFile,
  };
}

async function repackArchiveWithEdits(sourceTarball, destDir, destFilename, mutate) {
  const stage = await mkdtemp(join(destDir, 'repack-'));
  try {
    execFileSync('tar', ['-xzf', sourceTarball, '-C', stage]);
    await mutate(join(stage, 'package'));
    const outPath = join(destDir, destFilename);
    execFileSync('tar', ['-czf', outPath, '-C', stage, 'package']);
    const bytes = await readFile(outPath);
    return { tarball: outPath, bytes, digests: archiveDigests(bytes) };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

test('clean-room fresh-user manifold init, archive-consistent pin derivation, and verified manifold upgrade under pnpm@12.28.0', async (t) => {
  const workRoot = await realpath(await makeWorkRoot('manifold-init-upgrade-'));
  t.after(() => rm(workRoot, { recursive: true, force: true }));
  assertOutsideRepository(workRoot, await realpath(REPO_ROOT));

  // 1. Pack verified manifold archive bundle and copy it into an external releases dir.
  const bundleDir = join(workRoot, 'bundle');
  await mkdir(bundleDir, { recursive: true });
  const artifact = await packManifold({ repoRoot: REPO_ROOT, destination: bundleDir });

  const releasesDir = join(workRoot, 'releases');
  await mkdir(releasesDir, { recursive: true });
  const archiveFilename = basename(artifact.tarball);
  const externalArchive = join(releasesDir, archiveFilename);
  await cp(artifact.tarball, externalArchive);
  const sha512Hex = Buffer.from(artifact.integrity.slice('sha512-'.length), 'base64').toString('hex');
  await writeFile(join(releasesDir, 'SHA256SUMS'), `${artifact.sha256}  ${archiveFilename}\n`);
  await writeFile(join(releasesDir, 'SHA512SUMS'), `${sha512Hex}  ${archiveFilename}\n`);
  await writeFile(
    join(releasesDir, 'archive.json'),
    `${JSON.stringify({
      name: artifact.name,
      version: artifact.version,
      size: artifact.size,
      sha256: artifact.sha256,
      integrity: artifact.integrity,
    }, null, 2)}\n`,
  );

  // Unpack the tarball with ZERO node_modules in any ancestor to prove the
  // clean-room fresh-user bootstrap command works dependency-free.
  const unpackedDir = join(workRoot, 'unpacked');
  await mkdir(unpackedDir, { recursive: true });
  execFileSync('tar', ['-xzf', externalArchive, '-C', unpackedDir]);
  const unpackedCli = join(unpackedDir, 'package', 'dist', 'cli.js');
  assert.ok(existsSync(unpackedCli), 'unpacked archive missing dist/cli.js');
  assert.equal(existsSync(join(unpackedDir, 'package', 'node_modules')), false);

  const npmrcFile = join(workRoot, '.isolated-npmrc');
  await writeFile(npmrcFile, ISOLATED_NPMRC);
  const env = cleanroomEnv(workRoot, npmrcFile);

  // 1b. Clean-room unpacked CLI without --archive fails closed before creating any files
  //     because the packaged archive is private: true (not published to npmjs.org).
  const omittedArchiveDir = join(workRoot, 'site-without-archive');
  const initNoArchive = await runCmd(process.execPath, [unpackedCli, 'init', 'site-without-archive'], {
    cwd: workRoot,
    env,
  });
  assert.equal(initNoArchive.ok, false, 'expected init without --archive on private archive build to fail');
  assert.match(initNoArchive.output, /requires --archive/);
  assert.equal(existsSync(omittedArchiveDir), false, 'failed init without --archive must not create target directory');

  // 2. Clean-room fresh-user bootstrap across all three themes, with and without --math, and with --base /kestrel.
  //    Exercise MDX-sensitive titles on both default (satteri) and --math (unified) routes.
  const scenarios = [
    { name: 'site-ledger-root', theme: 'ledger', math: false, base: undefined, title: 'API {Reference} <v2> & $100' },
    { name: 'site-ledger-math', theme: 'ledger', math: true, base: undefined, title: 'Math {Guide} <v2> & $100' },
    { name: 'site-harbor-root', theme: 'harbor', math: false, base: undefined, title: 'Clean Room harbor' },
    { name: 'site-harbor-math-kestrel', theme: 'harbor', math: true, base: PREFIX, title: 'Clean Room harbor' },
    { name: 'site-custom-root', theme: 'custom', math: false, base: undefined, title: 'Clean Room custom' },
    { name: 'site-custom-math-kestrel', theme: 'custom', math: true, base: PREFIX, title: 'Clean Room custom' },
  ];

  let installedManifoldBin;

  for (const scenario of scenarios) {
    const siteDir = join(workRoot, scenario.name);
    const initArgs = [
      unpackedCli,
      'init',
      scenario.name,
      '--archive',
      externalArchive,
      '--theme',
      scenario.theme,
      '--title',
      scenario.title,
      '--site',
      ORIGIN,
      ...(scenario.math ? ['--math'] : []),
      ...(scenario.base ? ['--base', scenario.base] : []),
    ];
    const initRes = await runCmd(process.execPath, initArgs, { cwd: workRoot, env });
    assert.equal(initRes.ok, true, `${scenario.name} init failed:\n${initRes.output}`);

    // Generated project must contain zero .npmrc, zero internal URLs/credentials, and a relative file: archive locator.
    assert.equal(existsSync(join(siteDir, '.npmrc')), false, `${scenario.name} must not write .npmrc`);
    const pkgText = await readFile(join(siteDir, 'package.json'), 'utf8');
    const wsText = await readFile(join(siteDir, 'pnpm-workspace.yaml'), 'utf8');
    assert.ok(!pkgText.includes(':registry=') && !pkgText.includes('_authToken'));
    assert.ok(!wsText.includes(':registry=') && !wsText.includes('_authToken'));
    const generatedPkg = JSON.parse(pkgText);
    assert.equal(generatedPkg.dependencies['@maquinista-dev/manifold'], `file:../releases/${archiveFilename}`);
    if (scenario.math) {
      assert.ok(generatedPkg.dependencies.katex && generatedPkg.dependencies['rehype-katex']);
    } else {
      assert.equal(generatedPkg.dependencies.katex, undefined);
      assert.equal(generatedPkg.dependencies['rehype-katex'], undefined);
    }

    // Install, check, build, and verify AS WRITTEN (zero manifest edits!).
    for (const [label, cmdArgs] of [
      ['install', ['install']],
      ['check', ['run', 'check']],
      ['build', ['run', 'build']],
      ['verify', ['run', 'verify']],
    ]) {
      const step = await runCmd('pnpm', cmdArgs, { cwd: siteDir, env });
      assert.equal(step.ok, true, `${scenario.name} ${label} failed:\n${step.output}`);
    }

    if (!installedManifoldBin) {
      installedManifoldBin = join(siteDir, 'node_modules', '.bin', 'manifold');
    }

    const built = await readBuild(join(siteDir, 'dist'));
    const guideHtml = new TextDecoder().decode(built.get('guides/getting-started/index.html'));
    const expectedEscapedTitle = scenario.title
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
    assert.ok(
      guideHtml.includes(`Welcome to ${expectedEscapedTitle}.`),
      `${scenario.name}: expected rendered literal title ${JSON.stringify(expectedEscapedTitle)} in guide HTML`,
    );
    const landingHtml = new TextDecoder().decode(built.get('index.html'));
    assert.ok(
      landingHtml.includes(expectedEscapedTitle),
      `${scenario.name}: expected rendered literal title ${JSON.stringify(expectedEscapedTitle)} in landing HTML`,
    );
    if (scenario.math) {
      assert.match(guideHtml, /class="katex"/, `${scenario.name}: expected KaTeX HTML`);
      assert.match(guideHtml, /<math\b/, `${scenario.name}: expected MathML output`);
    }
    if (scenario.base === PREFIX) {
      assert.match(guideHtml, new RegExp(`rel="canonical" href="${ORIGIN}${PREFIX}/guides/getting-started/"`));
      const scan = prefixedBuildFindings(built, {
        origin: ORIGIN,
        base: PREFIX,
        surfaces: ['llms.txt', 'llms-full.txt', 'robots.txt', 'sitemap-index.xml', 'sitemap-0.xml'],
      });
      assert.deepEqual(scan.findings, [], `${scenario.name}: prefixed URLs escaped ${PREFIX}:\n${scan.findings.join('\n')}`);
    }
  }

  // 3. Archive-consistent pin derivation test (CLI from archive A against archive B and broken archive C).
  const altDir = join(workRoot, 'alt-archives');
  await mkdir(altDir, { recursive: true });
  const archiveB = await repackArchiveWithEdits(externalArchive, altDir, 'manifold-archive-b.tgz', async (pkgDir) => {
    const pinsPath = join(pkgDir, 'consumer-pins.json');
    const pins = JSON.parse(await readFile(pinsPath, 'utf8'));
    pins.recipes.check.typescript = '5.9.99';
    pins.recipes.math.katex = '0.16.99';
    await writeFile(pinsPath, `${JSON.stringify(pins, null, 2)}\n`);
  });

  const dirB = join(workRoot, 'site-from-archive-b');
  const initB = await runCmd(
    process.execPath,
    [unpackedCli, 'init', 'site-from-archive-b', '--archive', archiveB.tarball, '--math'],
    { cwd: workRoot, env },
  );
  assert.equal(initB.ok, true, `init against archive B failed:\n${initB.output}`);
  const pkgB = JSON.parse(await readFile(join(dirB, 'package.json'), 'utf8'));
  assert.equal(pkgB.devDependencies.typescript, '5.9.99', 'expected pins from selected archive B, not CLI archive A');
  assert.equal(pkgB.dependencies.katex, '0.16.99', 'expected math pins from selected archive B, not CLI archive A');

  const archiveC = await repackArchiveWithEdits(externalArchive, altDir, 'manifold-archive-c-broken.tgz', async (pkgDir) => {
    const pinsPath = join(pkgDir, 'consumer-pins.json');
    const pins = JSON.parse(await readFile(pinsPath, 'utf8'));
    pins.peers.astro = '9.9.9';
    await writeFile(pinsPath, `${JSON.stringify(pins, null, 2)}\n`);
  });
  const dirC = join(workRoot, 'site-from-archive-c');
  const initC = await runCmd(
    process.execPath,
    [unpackedCli, 'init', 'site-from-archive-c', '--archive', archiveC.tarball],
    { cwd: workRoot, env },
  );
  assert.equal(initC.ok, false, 'expected inconsistent archive C to be refused');
  assert.match(initC.output, /peers disagree/);
  assert.equal(existsSync(dirC), false, 'refused init must not create target directory');

  // 4. End-to-end verified `manifold upgrade` and negative controls under real pnpm@12.28.0.
  const staleDir = join(workRoot, 'stale-consumer');
  await mkdir(staleDir, { recursive: true });
  await cp(join(workRoot, 'site-ledger-root', 'pnpm-workspace.yaml'), join(staleDir, 'pnpm-workspace.yaml'));
  const stalePkgOriginal = `${JSON.stringify({
    name: 'stale-docs-site',
    version: '0.0.0',
    private: true,
    type: 'module',
    engines: { node: '>=20.0.0' },
    packageManager: 'pnpm@10.0.0',
    dependencies: {
      '@astrojs/markdown-remark': '7.2.0',
      '@astrojs/mdx': '8.0.1',
      '@astrojs/sitemap': '3.7.3',
      '@maquinista-dev/manifold': '0.3.0',
      '@mdx-js/mdx': '3.0.0',
      astro: '7.3.0',
      'remark-math': '5.0.0',
    },
  }, null, 2)}\n`;
  await writeFile(join(staleDir, 'package.json'), stalePkgOriginal);

  // 4a. --dry-run prints diff and leaves package.json + absent lockfile untouched.
  const dryRun = await runCmd(installedManifoldBin, ['upgrade', externalArchive, '--root', staleDir, '--dry-run'], {
    cwd: workRoot,
    env,
  });
  assert.equal(dryRun.ok, true, `upgrade --dry-run failed:\n${dryRun.output}`);
  assert.match(dryRun.output, /dry-run/);
  assert.match(dryRun.output, /dependencies\.astro: 7\.3\.0 -> 7\.4\.1/);
  assert.equal(await readFile(join(staleDir, 'package.json'), 'utf8'), stalePkgOriginal);
  assert.equal(existsSync(join(staleDir, 'pnpm-lock.yaml')), false);

  // 4b. Negative control: unverified archive (no sidecars, no --sha256/--integrity) rejected before any write.
  const unverifiedDir = join(workRoot, 'unverified-bundle');
  await mkdir(unverifiedDir, { recursive: true });
  const unverifiedTgz = join(unverifiedDir, archiveFilename);
  await cp(externalArchive, unverifiedTgz);
  const ctrlNoDigest = await runCmd(installedManifoldBin, ['upgrade', unverifiedTgz, '--root', staleDir], { cwd: workRoot, env });
  assert.equal(ctrlNoDigest.ok, false, 'expected archive without trusted digest to fail');
  assert.match(ctrlNoDigest.output, /refusing unverified candidate archive/);
  assert.equal(await readFile(join(staleDir, 'package.json'), 'utf8'), stalePkgOriginal);

  // 4c. Negative control: tampered archive bytes against valid SHA256SUMS rejected before any write.
  const tamperedDir = join(workRoot, 'tampered-bundle');
  await mkdir(tamperedDir, { recursive: true });
  const tamperedTgz = join(tamperedDir, archiveFilename);
  const tamperedBytes = Buffer.from(await readFile(externalArchive));
  tamperedBytes[tamperedBytes.length - 1] ^= 0xff;
  await writeFile(tamperedTgz, tamperedBytes);
  await cp(join(releasesDir, 'SHA256SUMS'), join(tamperedDir, 'SHA256SUMS'));
  const ctrlTampered = await runCmd(installedManifoldBin, ['upgrade', tamperedTgz, '--root', staleDir], { cwd: workRoot, env });
  assert.equal(ctrlTampered.ok, false, 'expected tampered archive bytes to fail');
  assert.match(ctrlTampered.output, /SHA256SUMS disagrees/);
  assert.equal(await readFile(join(staleDir, 'package.json'), 'utf8'), stalePkgOriginal);

  // 4d. Negative control: mismatched consumer-pins.json vs package.json (with valid --sha256) rejected before any write.
  const ctrlBrokenPins = await runCmd(
    installedManifoldBin,
    ['upgrade', archiveC.tarball, '--root', staleDir, '--sha256', archiveC.digests.sha256],
    { cwd: workRoot, env },
  );
  assert.equal(ctrlBrokenPins.ok, false, 'expected inconsistent archive C to fail upgrade');
  assert.match(ctrlBrokenPins.output, /peers disagree/);
  assert.equal(await readFile(join(staleDir, 'package.json'), 'utf8'), stalePkgOriginal);

  // 4e. Negative control: --spec override refused with exit code 2 before any write.
  const ctrlSpec = await runCmd(
    installedManifoldBin,
    ['upgrade', externalArchive, '--root', staleDir, '--spec', artifact.version],
    { cwd: workRoot, env },
  );
  assert.equal(ctrlSpec.code, 2, `expected exit 2 for --spec override, got ${ctrlSpec.code}`);
  assert.match(ctrlSpec.output, /--spec/);
  assert.equal(await readFile(join(staleDir, 'package.json'), 'utf8'), stalePkgOriginal);

  // 4f. Negative control: rollback when pnpm-lock.yaml is originally ABSENT (real pnpm resolution failure).
  const badPeerDir = join(workRoot, 'rollback-no-lock');
  await mkdir(badPeerDir, { recursive: true });
  await cp(join(staleDir, 'pnpm-workspace.yaml'), join(badPeerDir, 'pnpm-workspace.yaml'));
  const badPeerPkg = `${JSON.stringify({
    name: 'rollback-no-lock-site',
    version: '0.0.0',
    private: true,
    packageManager: 'pnpm@12.28.0',
    dependencies: {
      '@maquinista-dev/manifold': '0.3.0',
      '@maquinista-dev/nonexistent-manifold-pkg': '1.0.0',
      astro: '7.3.0',
    },
  }, null, 2)}\n`;
  await writeFile(join(badPeerDir, 'package.json'), badPeerPkg);
  const ctrlRollbackNoLock = await runCmd(
    installedManifoldBin,
    ['upgrade', externalArchive, '--root', badPeerDir],
    { cwd: workRoot, env },
  );
  assert.equal(ctrlRollbackNoLock.ok, false, 'expected resolution failure to fail upgrade');
  assert.equal(await readFile(join(badPeerDir, 'package.json'), 'utf8'), badPeerPkg);
  assert.equal(existsSync(join(badPeerDir, 'pnpm-lock.yaml')), false, 'rollback must remove newly created lockfile when absent before upgrade');

  // 4g. Real upgrade succeeds, runs pnpm install --lockfile-only, validates graph + exact path & SHA-512 binding.
  const realUpgrade = await runCmd(installedManifoldBin, ['upgrade', externalArchive, '--root', staleDir], {
    cwd: workRoot,
    env,
  });
  assert.equal(realUpgrade.ok, true, `real manifold upgrade failed:\n${realUpgrade.output}`);
  assert.match(realUpgrade.output, /upgraded and verified/);

  const upgradedPkg = JSON.parse(await readFile(join(staleDir, 'package.json'), 'utf8'));
  assert.equal(upgradedPkg.dependencies['@maquinista-dev/manifold'], `file:../releases/${archiveFilename}`);
  assert.equal(upgradedPkg.dependencies.astro, '7.4.1');
  assert.equal(upgradedPkg.dependencies['@mdx-js/mdx'], '3.1.1');
  assert.equal(upgradedPkg.dependencies['remark-math'], '6.0.0');
  assert.equal(upgradedPkg.dependencies['@astrojs/markdown-remark'], '7.3.1');
  assert.equal(upgradedPkg.packageManager, 'pnpm@12.28.0');
  assert.equal(upgradedPkg.engines.node, '>=22.22.0');

  const upgradedLock = await readPnpmLock(staleDir);
  assert.equal(checkStandaloneGraph(upgradedLock, upgradedPkg).ok, true);
  const lockedManifold = selectedPackage(
    '@maquinista-dev/manifold',
    upgradedLock.importers['.'].dependencies['@maquinista-dev/manifold'].version,
    upgradedLock,
  );
  assert.equal(lockedManifold.info.resolution.integrity, artifact.integrity);

  // 4h. Negative control: same-version second archive with compatible peers swapped during resolution
  //     fails closed on SHA-512 integrity mismatch AND restores BOTH package.json and pnpm-lock.yaml byte-for-byte.
  const sameVerDir = join(workRoot, 'same-version-swap');
  await mkdir(sameVerDir, { recursive: true });
  const altSameVersion = await repackArchiveWithEdits(externalArchive, sameVerDir, archiveFilename, async (pkgDir) => {
    const readmePath = join(pkgDir, 'README.md');
    const prev = existsSync(readmePath) ? await readFile(readmePath, 'utf8') : '';
    await writeFile(readmePath, `${prev}\n<!-- distinct bytes, same version & peers -->\n`);
  });
  assert.notEqual(altSameVersion.digests.integrity, artifact.integrity);

  const preSwapManifestBytes = await readFile(join(staleDir, 'package.json'));
  const preSwapLockBytes = await readFile(join(staleDir, 'pnpm-lock.yaml'));

  // Import upgradeSite from the installed packed consumer and swap the tarball right before pnpm runs.
  const { upgradeSite } = await import(join(workRoot, 'site-ledger-root', 'node_modules', '@maquinista-dev', 'manifold', 'dist', 'tools.js'));
  await assert.rejects(
    upgradeSite({
      root: staleDir,
      archive: altSameVersion.tarball,
      sha256: altSameVersion.digests.sha256,
      env,
      runResolve: async (dir, resolveEnv) => {
        // Substitute archive A (same version & compatible peers, different SHA-512) at the exact path before pnpm resolves!
        await cp(externalArchive, altSameVersion.tarball);
        const res = await runCmd('pnpm', ['install', '--lockfile-only', '--no-frozen-lockfile'], { cwd: dir, env: resolveEnv });
        if (!res.ok) throw new Error(res.output);
      },
    }),
    /lockfile integrity.*differs from verified archive SHA-512/,
  );
  assert.ok((await readFile(join(staleDir, 'package.json'))).equals(preSwapManifestBytes), 'rollback must restore package.json byte-for-byte');
  assert.ok((await readFile(join(staleDir, 'pnpm-lock.yaml'))).equals(preSwapLockBytes), 'rollback must restore existing pnpm-lock.yaml byte-for-byte');

  // 4i. Negative control: two-package pnpm workspace with shared root lockfile is refused BEFORE
  //     any write; BOTH the nested package manifest and shared workspace lockfile remain byte-for-byte identical.
  const wsRoot = join(workRoot, 'shared-workspace');
  const wsDocsDir = join(wsRoot, 'sites', 'docs');
  const wsOtherDir = join(wsRoot, 'sites', 'other');
  await mkdir(wsDocsDir, { recursive: true });
  await mkdir(wsOtherDir, { recursive: true });
  await writeFile(join(wsRoot, 'pnpm-workspace.yaml'), "packages:\n  - 'sites/*'\n");
  await writeFile(
    join(wsRoot, 'package.json'),
    `${JSON.stringify({ name: 'shared-ws-root', version: '0.0.0', private: true, packageManager: 'pnpm@12.28.0' }, null, 2)}\n`,
  );
  await writeFile(
    join(wsOtherDir, 'package.json'),
    `${JSON.stringify({ name: 'ws-other', version: '0.0.0', private: true }, null, 2)}\n`,
  );
  await writeFile(
    join(wsDocsDir, 'package.json'),
    `${JSON.stringify({
      name: 'ws-docs',
      version: '0.0.0',
      private: true,
      type: 'module',
      packageManager: 'pnpm@12.28.0',
      dependencies: {
        '@maquinista-dev/manifold': `file:../../../releases/${archiveFilename}`,
        astro: '7.4.1',
        '@mdx-js/mdx': '3.1.1',
        'remark-math': '6.0.0',
      },
    }, null, 2)}\n`,
  );
  const wsResolve = await runCmd('pnpm', ['install', '--lockfile-only'], { cwd: wsRoot, env });
  assert.equal(wsResolve.ok, true, `workspace setup pnpm install --lockfile-only failed:\n${wsResolve.output}`);
  const preWsManifestBytes = await readFile(join(wsDocsDir, 'package.json'));
  const preWsLockBytes = await readFile(join(wsRoot, 'pnpm-lock.yaml'));

  const wsCandidateDir = join(workRoot, 'ws-candidate');
  await mkdir(wsCandidateDir, { recursive: true });
  const wsCandidate = await repackArchiveWithEdits(externalArchive, wsCandidateDir, archiveFilename, async (pkgDir) => {
    const readmePath = join(pkgDir, 'README.md');
    const prev = existsSync(readmePath) ? await readFile(readmePath, 'utf8') : '';
    await writeFile(readmePath, `${prev}\n<!-- workspace candidate archive -->\n`);
  });

  const ctrlWorkspace = await runCmd(
    installedManifoldBin,
    ['upgrade', wsCandidate.tarball, '--root', wsDocsDir, '--sha256', wsCandidate.digests.sha256],
    { cwd: wsRoot, env },
  );
  assert.equal(ctrlWorkspace.ok, false, 'expected upgrade inside nested workspace package to fail');
  assert.match(ctrlWorkspace.output, /ancestor pnpm workspace manifest/);
  assert.ok(
    (await readFile(join(wsDocsDir, 'package.json'))).equals(preWsManifestBytes),
    'nested workspace package.json must remain byte-for-byte identical',
  );
  assert.ok(
    (await readFile(join(wsRoot, 'pnpm-lock.yaml'))).equals(preWsLockBytes),
    'shared workspace pnpm-lock.yaml must remain byte-for-byte identical',
  );
  assert.equal(existsSync(join(wsDocsDir, 'pnpm-lock.yaml')), false, 'must not create a stray nested lockfile');

  // 4j. Negative control: consumer without packageManager and a different pnpm version first on PATH
  //     refuses resolution and leaves manifest + lockfile byte-for-byte unchanged.
  const wrongPnpmBin = join(workRoot, 'wrong-pnpm-bin');
  await mkdir(wrongPnpmBin, { recursive: true });
  const wrongPnpmLog = join(workRoot, 'wrong-pnpm.log');
  const wrongPnpmPath = join(wrongPnpmBin, 'pnpm');
  await writeFile(
    wrongPnpmPath,
    `#!/bin/sh\necho "$@" >> ${JSON.stringify(wrongPnpmLog)}\nif [ "$1" = "--version" ]; then echo "10.27.0"; exit 0; fi\nexit 99\n`,
  );
  await chmod(wrongPnpmPath, 0o755);

  const noPmDir = join(workRoot, 'no-package-manager-consumer');
  await mkdir(noPmDir, { recursive: true });
  await cp(join(workRoot, 'site-ledger-root', 'pnpm-workspace.yaml'), join(noPmDir, 'pnpm-workspace.yaml'));
  const noPmPkgBytes = Buffer.from(
    `${JSON.stringify({
      name: 'no-pm-site',
      version: '0.0.0',
      private: true,
      type: 'module',
      dependencies: {
        '@maquinista-dev/manifold': '0.3.0',
        astro: '7.3.0',
        '@mdx-js/mdx': '3.0.0',
        'remark-math': '5.0.0',
      },
    }, null, 2)}\n`,
  );
  const noPmLockBytes = Buffer.from('# sentinel lockfile for resolver mismatch control\nlockfileVersion: "9.0"\n');
  await writeFile(join(noPmDir, 'package.json'), noPmPkgBytes);
  await writeFile(join(noPmDir, 'pnpm-lock.yaml'), noPmLockBytes);

  const ctrlWrongPnpm = await runCmd(
    installedManifoldBin,
    ['upgrade', externalArchive, '--root', noPmDir],
    { cwd: workRoot, env: { ...env, PATH: `${wrongPnpmBin}:${env.PATH ?? ''}` } },
  );
  assert.equal(ctrlWrongPnpm.ok, false, 'expected upgrade under wrong pnpm version to fail');
  assert.match(ctrlWrongPnpm.output, /refusing to resolve with pnpm@10\.27\.0.*requires pnpm@12\.28\.0/);
  assert.ok((await readFile(join(noPmDir, 'package.json'))).equals(noPmPkgBytes), 'manifest must remain byte-for-byte unchanged');
  assert.ok((await readFile(join(noPmDir, 'pnpm-lock.yaml'))).equals(noPmLockBytes), 'lockfile must remain byte-for-byte unchanged');
  assert.equal((await readFile(wrongPnpmLog, 'utf8')).trim(), '--version', 'must refuse before running pnpm install');

  // 4k. Consumer pinning a required peer (astro) only in devDependencies upgrades in-place without
  //     leaving a stale or duplicate declaration, passes graph validation, and agrees with frozen lockfile.
  const devPeerDir = join(workRoot, 'dev-peer-consumer');
  await mkdir(devPeerDir, { recursive: true });
  await cp(join(workRoot, 'site-ledger-root', 'pnpm-workspace.yaml'), join(devPeerDir, 'pnpm-workspace.yaml'));
  await writeFile(
    join(devPeerDir, 'package.json'),
    `${JSON.stringify({
      name: 'dev-peer-site',
      version: '0.0.0',
      private: true,
      type: 'module',
      packageManager: 'pnpm@12.28.0',
      dependencies: {
        '@maquinista-dev/manifold': '0.3.0',
        '@mdx-js/mdx': '3.0.0',
        'remark-math': '5.0.0',
      },
      devDependencies: {
        astro: '7.3.0',
      },
    }, null, 2)}\n`,
  );
  const devPeerUpgrade = await runCmd(
    installedManifoldBin,
    ['upgrade', externalArchive, '--root', devPeerDir],
    { cwd: workRoot, env },
  );
  assert.equal(devPeerUpgrade.ok, true, `devDependencies peer upgrade failed:\n${devPeerUpgrade.output}`);
  const devPeerPkg = JSON.parse(await readFile(join(devPeerDir, 'package.json'), 'utf8'));
  assert.equal(devPeerPkg.dependencies.astro, undefined, 'astro must not be duplicated into dependencies');
  assert.equal(devPeerPkg.devDependencies.astro, '7.4.1', 'astro must be upgraded in devDependencies');
  const devPeerLock = await readPnpmLock(devPeerDir);
  assert.equal(checkStandaloneGraph(devPeerLock, devPeerPkg).ok, true);
  const devPeerFrozen = await runCmd('pnpm', ['install', '--lockfile-only', '--frozen-lockfile'], {
    cwd: devPeerDir,
    env,
  });
  assert.equal(devPeerFrozen.ok, true, `frozen resolution disagreed with upgraded devDependencies manifest:\n${devPeerFrozen.output}`);

  // 4l. Negative control: standalone Git checkout with `gitBranchLockfile: true` refuses before writing;
  //     manifest and branch lockfile (and any main lockfile) remain byte-for-byte identical.
  const branchGitDir = join(workRoot, 'branch-lockfile-repo');
  await mkdir(branchGitDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'docs-change'], { cwd: branchGitDir, stdio: 'ignore' });
  await writeFile(
    join(branchGitDir, 'pnpm-workspace.yaml'),
    `${await readFile(join(workRoot, 'site-ledger-root', 'pnpm-workspace.yaml'), 'utf8')}gitBranchLockfile: true\n`,
  );
  await writeFile(
    join(branchGitDir, 'package.json'),
    `${JSON.stringify({
      name: 'branch-lock-site',
      version: '0.0.0',
      private: true,
      type: 'module',
      packageManager: 'pnpm@12.28.0',
      dependencies: {
        '@maquinista-dev/manifold': `file:../releases/${archiveFilename}`,
        astro: '7.4.1',
        '@mdx-js/mdx': '3.1.1',
        'remark-math': '6.0.0',
      },
    }, null, 2)}\n`,
  );
  const branchSetup = await runCmd('pnpm', ['install', '--lockfile-only'], { cwd: branchGitDir, env });
  assert.equal(branchSetup.ok, true, `branch lockfile setup failed:\n${branchSetup.output}`);
  const branchLockFile = join(branchGitDir, 'pnpm-lock.docs-change.yaml');
  assert.equal(existsSync(branchLockFile), true, 'expected pnpm to create pnpm-lock.docs-change.yaml');
  const preBranchManifestBytes = await readFile(join(branchGitDir, 'package.json'));
  const preBranchLockBytes = await readFile(branchLockFile);
  const mainLockPath = join(branchGitDir, 'pnpm-lock.yaml');
  const hadMainLock = existsSync(mainLockPath);
  const preMainLockBytes = hadMainLock ? await readFile(mainLockPath) : null;

  const ctrlBranchLock = await runCmd(
    installedManifoldBin,
    ['upgrade', wsCandidate.tarball, '--root', branchGitDir, '--sha256', wsCandidate.digests.sha256],
    { cwd: branchGitDir, env },
  );
  assert.equal(ctrlBranchLock.ok, false, 'expected upgrade with gitBranchLockfile: true to fail');
  assert.match(ctrlBranchLock.output, /branch lockfiles/);
  assert.ok(
    (await readFile(join(branchGitDir, 'package.json'))).equals(preBranchManifestBytes),
    'manifest must remain byte-for-byte identical',
  );
  assert.ok(
    (await readFile(branchLockFile)).equals(preBranchLockBytes),
    'branch lockfile must remain byte-for-byte identical',
  );
  assert.equal(existsSync(mainLockPath), hadMainLock, 'main pnpm-lock.yaml existence must not change');
  if (hadMainLock && preMainLockBytes !== null) {
    assert.ok(
      (await readFile(mainLockPath)).equals(preMainLockBytes),
      'main pnpm-lock.yaml must remain byte-for-byte identical',
    );
  }

  // 4m. Negative control: native pnpm 12 `PNPM_CONFIG_GIT_BRANCH_LOCKFILE=true` and `PNPM_CONFIG_LOCKFILE_DIR`
  //     overrides (plus external XDG pnpm rc) refuse before mutating manifest or creating stray lockfiles.
  const pnpmCfgGitDir = join(workRoot, 'pnpm-config-env-repo');
  await mkdir(pnpmCfgGitDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'docs-change'], { cwd: pnpmCfgGitDir, stdio: 'ignore' });
  await cp(join(workRoot, 'site-ledger-root', 'pnpm-workspace.yaml'), join(pnpmCfgGitDir, 'pnpm-workspace.yaml'));
  await writeFile(
    join(pnpmCfgGitDir, 'package.json'),
    `${JSON.stringify({
      name: 'pnpm-cfg-env-site',
      version: '0.0.0',
      private: true,
      type: 'module',
      packageManager: 'pnpm@12.28.0',
      dependencies: {
        '@maquinista-dev/manifold': `file:../releases/${archiveFilename}`,
        astro: '7.4.1',
        '@mdx-js/mdx': '3.1.1',
        'remark-math': '6.0.0',
      },
    }, null, 2)}\n`,
  );
  const envRepoSetup = await runCmd('pnpm', ['install', '--lockfile-only'], { cwd: pnpmCfgGitDir, env });
  assert.equal(envRepoSetup.ok, true, `pnpm-config-env setup failed:\n${envRepoSetup.output}`);
  const preEnvManifest = await readFile(join(pnpmCfgGitDir, 'package.json'));
  const preEnvLock = await readFile(join(pnpmCfgGitDir, 'pnpm-lock.yaml'));

  const ctrlPnpmCfgBranch = await runCmd(
    installedManifoldBin,
    ['upgrade', wsCandidate.tarball, '--root', pnpmCfgGitDir, '--sha256', wsCandidate.digests.sha256],
    { cwd: pnpmCfgGitDir, env: { ...env, PNPM_CONFIG_GIT_BRANCH_LOCKFILE: 'true' } },
  );
  assert.equal(ctrlPnpmCfgBranch.ok, false, 'expected PNPM_CONFIG_GIT_BRANCH_LOCKFILE=true to fail');
  assert.match(ctrlPnpmCfgBranch.output, /branch lockfiles/);
  assert.ok((await readFile(join(pnpmCfgGitDir, 'package.json'))).equals(preEnvManifest));
  assert.ok((await readFile(join(pnpmCfgGitDir, 'pnpm-lock.yaml'))).equals(preEnvLock));
  assert.equal(existsSync(join(pnpmCfgGitDir, 'pnpm-lock.docs-change.yaml')), false, 'must not create stray branch lockfile');

  const siblingLockDir = join(workRoot, 'sibling-lock-target');
  await mkdir(siblingLockDir, { recursive: true });
  const ctrlPnpmCfgLockDir = await runCmd(
    installedManifoldBin,
    ['upgrade', wsCandidate.tarball, '--root', pnpmCfgGitDir, '--sha256', wsCandidate.digests.sha256],
    { cwd: pnpmCfgGitDir, env: { ...env, PNPM_CONFIG_LOCKFILE_DIR: siblingLockDir } },
  );
  assert.equal(ctrlPnpmCfgLockDir.ok, false, 'expected PNPM_CONFIG_LOCKFILE_DIR outside root to fail');
  assert.match(ctrlPnpmCfgLockDir.output, /redirects lockfile outside/);
  assert.ok((await readFile(join(pnpmCfgGitDir, 'package.json'))).equals(preEnvManifest));
  assert.ok((await readFile(join(pnpmCfgGitDir, 'pnpm-lock.yaml'))).equals(preEnvLock));
  assert.equal(existsSync(join(siblingLockDir, 'pnpm-lock.yaml')), false, 'must not create stray sibling lockfile');

  // 4n. Positive control: the exact same standalone repo succeeds cleanly with both overrides unset.
  const ctrlPnpmCfgClean = await runCmd(
    installedManifoldBin,
    ['upgrade', wsCandidate.tarball, '--root', pnpmCfgGitDir, '--sha256', wsCandidate.digests.sha256],
    { cwd: pnpmCfgGitDir, env },
  );
  assert.equal(ctrlPnpmCfgClean.ok, true, `clean standalone upgrade failed:\n${ctrlPnpmCfgClean.output}`);
  assert.equal(existsSync(join(pnpmCfgGitDir, 'pnpm-lock.docs-change.yaml')), false);
  assert.equal(existsSync(join(siblingLockDir, 'pnpm-lock.yaml')), false);

  // 4o. Negative control: `mergeGitBranchLockfilesBranchPattern` matching the current branch
  //     refuses before any write so manifest, pnpm-lock.yaml, and existing pnpm-lock.docs-old.yaml
  //     all remain byte-for-byte identical.
  const mergeBranchDir = join(workRoot, 'merge-branch-lockfile-repo');
  await mkdir(mergeBranchDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'docs-change'], { cwd: mergeBranchDir, stdio: 'ignore' });
  await cp(join(workRoot, 'site-ledger-root', 'pnpm-workspace.yaml'), join(mergeBranchDir, 'pnpm-workspace.yaml'));
  await writeFile(
    join(mergeBranchDir, 'package.json'),
    `${JSON.stringify({
      name: 'merge-branch-lock-site',
      version: '0.0.0',
      private: true,
      type: 'module',
      packageManager: 'pnpm@12.28.0',
      dependencies: {
        '@maquinista-dev/manifold': `file:../releases/${archiveFilename}`,
        astro: '7.4.1',
        '@mdx-js/mdx': '3.1.1',
        'remark-math': '6.0.0',
      },
    }, null, 2)}\n`,
  );
  const mergeSetup = await runCmd('pnpm', ['install', '--lockfile-only'], { cwd: mergeBranchDir, env });
  assert.equal(mergeSetup.ok, true, `merge-branch setup failed:\n${mergeSetup.output}`);
  const oldBranchLock = join(mergeBranchDir, 'pnpm-lock.docs-old.yaml');
  await cp(join(mergeBranchDir, 'pnpm-lock.yaml'), oldBranchLock);
  await writeFile(
    join(mergeBranchDir, 'pnpm-workspace.yaml'),
    `${await readFile(join(mergeBranchDir, 'pnpm-workspace.yaml'), 'utf8')}mergeGitBranchLockfilesBranchPattern:\n  - 'docs-*'\n`,
  );
  const preMergeManifest = await readFile(join(mergeBranchDir, 'package.json'));
  const preMergeMainLock = await readFile(join(mergeBranchDir, 'pnpm-lock.yaml'));
  const preMergeOldLock = await readFile(oldBranchLock);

  const ctrlMergeBranch = await runCmd(
    installedManifoldBin,
    ['upgrade', wsCandidate.tarball, '--root', mergeBranchDir, '--sha256', wsCandidate.digests.sha256],
    { cwd: mergeBranchDir, env },
  );
  assert.equal(ctrlMergeBranch.ok, false, 'expected upgrade with mergeGitBranchLockfilesBranchPattern to fail');
  assert.match(ctrlMergeBranch.output, /branch-lockfile merging/);
  assert.ok((await readFile(join(mergeBranchDir, 'package.json'))).equals(preMergeManifest));
  assert.ok((await readFile(join(mergeBranchDir, 'pnpm-lock.yaml'))).equals(preMergeMainLock));
  assert.ok((await readFile(oldBranchLock)).equals(preMergeOldLock), 'existing branch lockfile must remain byte-for-byte identical');
});
