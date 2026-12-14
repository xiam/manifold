import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspectArchive, MANIFOLD, verifyArchiveBundle } from '../lib/package-archive.mjs';
import { makeWorkRoot, packManifold } from '../lib/packed-consumer.mjs';
import { protectedTagEvidence, requireArchiveTag, requireProtectedTagEvidence, requireUnusedLegacyVersion } from '../lib/release-eligibility.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

test('the real packed bundle has installable content, exact metadata and a registry refusal', async (t) => {
  const work = await makeWorkRoot('manifold-archive-test-');
  t.after(() => rm(work, { recursive: true, force: true }));
  const artifact = await packManifold({ repoRoot, destination: join(work, 'pack') });
  const destination = dirname(artifact.tarball);
  const filename = basename(artifact.tarball);
  const bytes = await readFile(artifact.tarball);

  await t.test('inventory, byte length and both checksum files derive from the archive', async () => {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const sha512 = createHash('sha512').update(bytes).digest('hex');
    const paths = execFileSync('tar', ['-tzf', artifact.tarball], { encoding: 'utf8' }).trimEnd()
      .split('\n').map((path) => path.slice('package/'.length)).sort();
    assert.equal(artifact.size, bytes.length);
    assert.equal(artifact.integrity, `sha512-${Buffer.from(sha512, 'hex').toString('base64')}`);
    assert.equal(artifact.sha256, sha256);
    assert.deepEqual(artifact.files, paths);
    assert.equal(await readFile(join(destination, 'SHA256SUMS'), 'utf8'), `${sha256}  ${filename}\n`);
    assert.equal(await readFile(join(destination, 'SHA512SUMS'), 'utf8'), `${sha512}  ${filename}\n`);
    assert.deepEqual(await verifyArchiveBundle({ repoRoot, destination }), artifact);
  });

  await t.test('altered bytes and incorrect evidence fail closed', async () => {
    const copy = join(work, 'tampered');
    await cp(destination, copy, { recursive: true });
    const tarball = join(copy, filename);
    const altered = Buffer.from(bytes);
    altered[Math.floor(altered.length / 2)] ^= 1;
    await writeFile(tarball, altered);
    await assert.rejects(verifyArchiveBundle({ repoRoot, destination: copy }), /archive integrity disagrees/);

    await writeFile(tarball, bytes);
    await writeFile(join(copy, 'SHA256SUMS'), 'incorrect\n');
    await assert.rejects(verifyArchiveBundle({ repoRoot, destination: copy }), /SHA256SUMS disagrees/);
  });

  await t.test('omitted required files and mismatched versions fail from the archive contents', async () => {
    const copy = join(work, 'omitted');
    await mkdir(copy);
    const tarball = join(copy, filename);
    execFileSync('tar', ['-xzf', artifact.tarball, '-C', copy]);
    for (const missing of [
      'LICENSE',
      'NOTICE',
      'consumer-pins.json',
      'dist/content.d.ts',
      'dist/content.d.ts.map',
      'src/content.ts',
      'dist/cli.js',
      'dist/tools.d.ts',
      'dist/themes.d.ts',
      'dist/astro.d.ts',
      'src/astro/routes/LandingRoute.astro',
      'src/astro/routes/DocumentRoute.astro',
      'themes/Head.astro',
      'themes/ledger/Landing.astro',
      'themes/harbor/DocumentLayout.astro',
      'themes/ledger/fonts/OFL-SourceSerif4.md',
      'themes/harbor/fonts/PROVENANCE.md',
      'themes/ledger/fonts/SourceSerif4-Regular.ttf.woff2',
    ]) {
      execFileSync('tar', ['-czf', tarball, '-C', copy, ...artifact.files
        .filter((file) => file !== missing).map((file) => `package/${file}`)]);
      await assert.rejects(inspectArchive(tarball, artifact), new RegExp(`archive is missing ${missing.replaceAll('.', '\\.')}`));
    }
    const ledgerDocPath = join(copy, 'package', 'themes', 'ledger', 'DocumentLayout.astro');
    const origLedgerDoc = await readFile(ledgerDocPath, 'utf8');
    await writeFile(ledgerDocPath, origLedgerDoc.replace("import Head from '../Head.astro';", "import Head from '../MissingHead.astro';"));
    execFileSync('tar', ['-czf', tarball, '-C', copy, ...artifact.files.map((file) => `package/${file}`)]);
    await assert.rejects(inspectArchive(tarball, artifact), /archive is missing themes\/MissingHead\.astro/);
    await writeFile(ledgerDocPath, origLedgerDoc);
    const cliPath = join(copy, 'package', 'dist', 'cli.js');
    const origCli = await readFile(cliPath, 'utf8');
    await writeFile(cliPath, origCli.replace(/^#!\/usr\/bin\/env node\n/, ''));
    execFileSync('tar', ['-czf', tarball, '-C', copy, ...artifact.files.map((file) => `package/${file}`)]);
    await assert.rejects(inspectArchive(tarball, artifact), /archive bin manifold .* must start with #!\/usr\/bin\/env node/);
    await writeFile(cliPath, origCli);
    const manifestPath = join(copy, 'package', 'package.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    manifest.version = '987.654.321';
    await writeFile(manifestPath, JSON.stringify(manifest));
    execFileSync('tar', ['-czf', tarball, '-C', copy, ...artifact.files.map((file) => `package/${file}`)]);
    await assert.rejects(inspectArchive(tarball, artifact), /archive identity .* disagrees/);
  });

  await t.test('retaining the protected tag records the CI job without changing archive bytes', async () => {
    const copy = join(work, 'retention');
    await cp(destination, copy, { recursive: true });
    const tag = `v${artifact.version}`;
    const cli = (action, extras = [], changes = {}) => spawnSync(process.execPath, [
      join(repoRoot, 'scripts', 'package-archive.mjs'), action, copy, ...extras,
    ], {
      env: {
        ...process.env,
        CI_COMMIT_REF_PROTECTED: 'true',
        CI_COMMIT_SHA: artifact.source,
        CI_COMMIT_TAG: tag,
        CI_PIPELINE_ID: '13',
        CI_JOB_ID: '27',
        ...changes,
      },
      encoding: 'utf8',
    });
    const ordinary = cli('check-release-eligibility', [tag]);
    assert.equal(ordinary.status, 1);
    assert.match(ordinary.stderr, /test archive has no protected-tag retention evidence/);
    const unprotected = cli('retain', [], { CI_COMMIT_REF_PROTECTED: 'false' });
    assert.equal(unprotected.status, 1);
    assert.match(unprotected.stderr, /requires the protected tag job/);
    const retained = cli('retain');
    assert.equal(retained.status, 0, retained.stderr);
    const evidence = JSON.parse(await readFile(join(copy, 'protected-tag.json'), 'utf8'));
    assert.deepEqual(evidence, { tag, source: artifact.source, sha256: artifact.sha256, pipeline: '13', job: '27' });
    assert.deepEqual(await readFile(join(copy, filename)), bytes);
  });

  await t.test('pnpm refuses registry publication of the archived manifest while offline', async () => {
    const copy = join(work, 'offline');
    await mkdir(copy);
    const { packageManager } = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'));
    await writeFile(join(copy, 'package.json'), JSON.stringify({ private: true, packageManager }));
    // Corepack selects the pinned executable. Disable pnpm's redundant boot
    // resolution here so the offline loopback registry cannot mask the private-package refusal.
    await writeFile(join(copy, 'pnpm-workspace.yaml'), 'pmOnFail: ignore\n');
    const result = spawnSync('pnpm', [
      'publish', '--offline', '--ignore-scripts',
      '--registry=http://127.0.0.1:9/', artifact.tarball,
    ], { cwd: copy, env: {
      PATH: process.env.PATH, HOME: process.env.HOME, COREPACK_HOME: process.env.COREPACK_HOME,
      PNPM_CONFIG_HOME: copy, PNPM_CONFIG_NPMRC_AUTH_FILE: join(copy, '.npmrc'),
    }, encoding: 'utf8' });
    assert.equal(result.status, 1, result.error?.message);
    assert.match(result.stderr, /ERR_PNPM_PRIVATE_PACKAGE/);
  });
});

test('release admission requires the tag and archived version to agree', () => {
  assert.doesNotThrow(() => requireArchiveTag('0.5.0', 'v0.5.0'));
  for (const tag of ['0.5.0', 'v0.4.0', 'v0.5.0-rc.1', 'v0.50.0', '']) {
    assert.throws(() => requireArchiveTag('0.5.0', tag), /release requires tag v0.5.0/);
  }
});

test('release admission refuses ordinary archives and mismatched retention evidence', () => {
  const artifact = { version: '0.5.0', source: 'source', sha256: 'archive-digest' };
  const env = {
    CI_COMMIT_REF_PROTECTED: 'true', CI_COMMIT_TAG: 'v0.5.0', CI_COMMIT_SHA: artifact.source,
    CI_PIPELINE_ID: '13', CI_JOB_ID: '27',
  };
  const evidence = protectedTagEvidence(artifact, env);
  assert.doesNotThrow(() => requireProtectedTagEvidence(artifact, 'v0.5.0', evidence));
  assert.throws(() => protectedTagEvidence(artifact, { ...env, CI_COMMIT_REF_PROTECTED: 'false' }), /requires the protected tag job/);
  assert.throws(() => protectedTagEvidence(artifact, { ...env, CI_COMMIT_SHA: 'other' }), /requires the protected tag job/);
  for (const mismatch of [undefined, { ...evidence, sha256: 'other' }, { ...evidence, source: 'other' }]) {
    assert.throws(() => requireProtectedTagEvidence(artifact, 'v0.5.0', mismatch), /lacks matching protected-tag/);
  }
});

test('legacy release evidence reserves retired versions and rejects exact records in every status', async () => {
  const never = () => assert.fail('known legacy version must fail before lookup');
  await assert.rejects(requireUnusedLegacyVersion('0.4.0', never), /already published/);
  const statuses = ['processing', 'error', 'default', 'deprecated', 'hidden', 'pending_destruction'];
  for (const found of statuses) {
    const matching = { name: MANIFOLD, version: '0.5.0', package_type: 'npm', status: found };
    const other = { ...matching, name: `${MANIFOLD}-other` };
    const readPage = async (status, page) => status !== found ? [] : (
      page === 1 ? Array.from({ length: 100 }, () => other) : [matching]
    );
    assert.equal(await requireUnusedLegacyVersion('0.5.0', readPage), false, found);
  }
});

test('only exhaustive and corroborated legacy evidence establishes absence', async () => {
  const visits = [];
  assert.equal(await requireUnusedLegacyVersion('0.5.0', async (status, page) => {
    visits.push([status, page]);
    return [];
  }), true);
  assert.equal(visits.length, 12);
  assert.deepEqual(visits.slice(0, 6), visits.slice(6, 12));
  await assert.rejects(requireUnusedLegacyVersion('0.5.0', async () => {
    throw new Error('registry unavailable');
  }), /evidence unavailable: registry unavailable/);
  await assert.rejects(requireUnusedLegacyVersion('0.5.0', async () => ({})), /evidence unavailable: invalid registry results/);
});
