/** Resolve every maintained standalone consumer against the verified archive. */
import { execFileSync } from 'node:child_process';
import { copyFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readManual, scaffoldTutorial, TUTORIAL, validateInitManifest } from './check-guide.mjs';
import { advisory, fixtureCompleteness, peerMismatch } from './lib/consumer-pins.mjs';
import { loadManual } from './lib/manual.mjs';
import {
  ISOLATED_NPMRC,
  lockedArtifact,
  makeWorkRoot,
  packManifold,
  runConsumerSteps,
  runPackedConsumer,
} from './lib/packed-consumer.mjs';
import { checkStandaloneGraph, describeGraph, readPnpmLock, selectedPackage } from './lib/pnpm-lock.mjs';
import { CONSUMER_PINS, consumerPinsFrom, render, resolverVersion, STRICT_FIXTURE } from './required-consumer-pins.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));

async function assertResolver(workRoot) {
  const { packageManager } = await readJson(join(REPO_ROOT, 'package.json'));
  const version = resolverVersion(packageManager);
  if (!version) throw new Error('expected an exact pnpm packageManager pin');
  const dir = join(workRoot, 'resolver');
  await mkdir(dir);
  await writeFile(join(dir, 'package.json'), JSON.stringify({ private: true, packageManager }));
  const result = await runConsumerSteps(dir, [{ name: 'resolver', command: ['pnpm', '--version'] }], { repoRoot: REPO_ROOT });
  if (result.failed || result.steps[0].output.trim() !== version) {
    throw new Error(`expected pinned pnpm ${version}; pnpm --version returned ${result.steps[0].output.trim()}`);
  }
  console.log(`✓ pnpm ${version}`);
}

async function tutorialScaffold(workRoot, artifact, npmrcPath) {
  const manual = await readManual();
  const { runs, problems } = await loadManual({ manual, tutorial: TUTORIAL, strict: new Set(), repoRoot: REPO_ROOT });
  if (problems.length) throw new Error(problems.join('\n'));
  const init = runs.get('init');
  if (!init?.length) throw new Error('tutorial manual has no run "init" block');
  const scaffold = await scaffoldTutorial({ workRoot, artifact, init, name: 'tutorial-bootstrap', npmrcPath, repoRoot: REPO_ROOT });
  if (scaffold.run.failed) {
    throw new Error(`tutorial run "init" failed at "${scaffold.run.failed.name}":\n${scaffold.run.failed.output}`);
  }
  const initProblems = await validateInitManifest(scaffold.siteDir, scaffold.releaseArtifact, REPO_ROOT);
  if (initProblems.length) throw new Error(initProblems.join('\n'));
  return scaffold;
}

async function main() {
  const workRoot = await makeWorkRoot('manifold-consumer-pins-');
  try {
    await assertResolver(workRoot);
    const pins = await consumerPinsFrom(REPO_ROOT);
    if (await readFile(join(REPO_ROOT, CONSUMER_PINS), 'utf8') !== render(pins)) {
      throw new Error(`${CONSUMER_PINS} is stale; run node scripts/required-consumer-pins.mjs --write`);
    }
    const strictSource = join(REPO_ROOT, STRICT_FIXTURE, '..');
    const problems = fixtureCompleteness(await readJson(join(REPO_ROOT, STRICT_FIXTURE)), pins);
    if (problems.length) throw new Error(problems.join('\n'));

    const npmrcPath = join(workRoot, 'isolated.npmrc');
    await writeFile(npmrcPath, ISOLATED_NPMRC);
    const artifact = await packManifold({ repoRoot: REPO_ROOT, destination: join(workRoot, 'pack') });
    const options = { artifact, repoRoot: REPO_ROOT, workRoot, manifestOnly: true };
    const tutorial = await tutorialScaffold(workRoot, artifact, npmrcPath);
    const tutorialOriginalBytes = await readFile(join(tutorial.siteDir, 'package.json'));
    const consumers = [
      { name: 'strict', source: strictSource, artifact, manifestMode: 'rewrite-version' },
      { name: 'project-site', source: join(REPO_ROOT, 'examples/project-site'), artifact, manifestMode: 'rewrite-version' },
      { name: 'tutorial', source: tutorial.siteDir, artifact: tutorial.releaseArtifact, manifestMode: 'bound-archive' },
    ];
    let valid;
    for (const { name, source, artifact: consumerArtifact, manifestMode } of consumers) {
      const manifest = await readJson(join(source, 'package.json'));
      if (manifest.packageManager !== pins.resolver) throw new Error(`${name}: expected packageManager ${pins.resolver}`);
      for (const { text } of advisory(manifest, pins)) console.log(`  ${name}: ${text}`);
      const result = await runPackedConsumer({ ...options, artifact: consumerArtifact, source, name, manifestMode });
      if (result.failed) throw new Error(`${name}: ${result.failed.name} failed:\n${result.failed.output}`);
      if (name === 'tutorial' && !(await readFile(join(source, 'package.json'))).equals(tutorialOriginalBytes)) {
        throw new Error('tutorial: bound-archive validation modified init-generated package.json bytes');
      }
      console.log(`✓ ${name} (${manifestMode}): valid lock graph with ${result.graph.nested.length} nested package versions`);
      if (name === 'strict') valid = result;
    }

    const bracketed = join(workRoot, 'archive (verified)');
    await mkdir(bracketed);
    const tarball = join(bracketed, basename(artifact.tarball));
    await copyFile(artifact.tarball, tarball);
    const pathProof = await runPackedConsumer({ ...options, artifact: { ...artifact, tarball }, source: strictSource, name: 'archive-path' });
    if (pathProof.failed) throw new Error(`archive path with parentheses: ${pathProof.failed.name} failed:\n${pathProof.failed.output}`);
    console.log('✓ strict fixture resolves identical archive bytes from a path containing parentheses');

    const mismatch = await runPackedConsumer({
      ...options, source: strictSource, name: 'peer-conflict',
      mutate: async (dir) => {
        const path = join(dir, 'package.json');
        const manifest = await readJson(path);
        manifest.dependencies['@mdx-js/mdx'] = '3.1.0';
        await writeFile(path, JSON.stringify(manifest));
      },
    });
    if (mismatch.failed?.name !== 'install' || !peerMismatch(mismatch.failed.output, '@mdx-js/mdx', '3.1.0', pins.peers['@mdx-js/mdx'], artifact.name)) {
      throw new Error(`the deliberate manifold peer mismatch did not fail as expected:\n${mismatch.failed?.output ?? '(resolved)'}`);
    }
    console.log('✓ pnpm refused the deliberate @mdx-js/mdx peer mismatch');

    // Exercise the validator independently of pnpm's exit status, from a
    // genuine successful lock with distinct, legitimate nested versions.
    const lock = await readPnpmLock(valid.dir);
    const root = lock.importers['.'].dependencies;
    const engineSnapshot = lock.snapshots[`${artifact.name}@${root[artifact.name].version}`];
    const focus = '@astrojs/markdown-satteri';
    const nested = valid.graph.nested.find(({ package: name }) => name === focus);
    if (!nested) throw new Error(`expected legitimate nested versions of ${focus}`);
    console.log(`✓ nested (valid): ${focus} ${nested.versions.join(' + ')}`);
    delete engineSnapshot.dependencies['@mdx-js/mdx'];
    const invalid = checkStandaloneGraph(lock, await readJson(join(valid.dir, 'package.json')));
    if (invalid.ok || !invalid.invalid.some(({ package: name, from }) =>
      name === '@mdx-js/mdx' && from.startsWith(`${artifact.name}@file:`))) {
      throw new Error('the lock validator missed an invalid manifold peer edge');
    }
    console.log(`✓ lock validator rejected a missing required peer edge\n  ${describeGraph(invalid).join('\n  ')}`);

    // Bound-archive mode (#64): unpack the verified archive cleanly, run `manifold init`
    // in a nested directory with a relative `file:` locator to an outside archive, and
    // validate it in place with original manifest bytes unchanged.
    const releasesDir = join(workRoot, 'releases');
    const altReleasesDir = join(workRoot, 'alt-releases');
    const unpackedDir = join(workRoot, 'unpacked-cli');
    await mkdir(releasesDir, { recursive: true });
    await mkdir(altReleasesDir, { recursive: true });
    await mkdir(unpackedDir, { recursive: true });
    const archiveFilename = basename(artifact.tarball);
    const releaseTarball = join(releasesDir, archiveFilename);
    const copyBTarball = join(altReleasesDir, archiveFilename);
    await copyFile(artifact.tarball, releaseTarball);
    await copyFile(artifact.tarball, copyBTarball);
    const releaseArtifact = { ...artifact, tarball: releaseTarball };

    execFileSync('tar', ['-xzf', releaseTarball, '-C', unpackedDir]);
    const unpackedCli = join(unpackedDir, 'package', 'dist', 'cli.js');
    const nestedInitDir = join(workRoot, 'nested', 'deep', 'init-site');
    await mkdir(join(workRoot, 'nested', 'deep'), { recursive: true });
    execFileSync(
      process.execPath,
      [unpackedCli, 'init', nestedInitDir, '--archive', releaseTarball, '--theme', 'ledger', '--math'],
      { cwd: workRoot, encoding: 'utf8' },
    );

    const originalInitManifest = await readFile(join(nestedInitDir, 'package.json'));
    const initManifestJson = JSON.parse(originalInitManifest.toString('utf8'));
    const expectedRelSpec = `file:../../../releases/${archiveFilename}`;
    if (initManifestJson.dependencies?.[artifact.name] !== expectedRelSpec) {
      throw new Error(
        `expected nested init manifest to bind ${expectedRelSpec}, got ${JSON.stringify(initManifestJson.dependencies?.[artifact.name])}`,
      );
    }
    const boundResult = await runPackedConsumer({
      ...options,
      artifact: releaseArtifact,
      source: nestedInitDir,
      name: 'init-bound',
      manifestMode: 'bound-archive',
    });
    if (boundResult.failed) {
      throw new Error(`init-bound: ${boundResult.failed.name} failed:\n${boundResult.failed.output}`);
    }
    if (!(await readFile(join(nestedInitDir, 'package.json'))).equals(originalInitManifest)) {
      throw new Error('init-bound: bound-archive mode modified original package.json bytes');
    }
    console.log(`✓ init-bound: nested relative file: locator validated unchanged (${boundResult.graph.nested.length} nested versions)`);

    // Bound-archive negative control 1: identically versioned archive reached by a different
    // relative locator fails closed without rewriting the manifest.
    const wrongLocatorDir = join(workRoot, 'nested', 'deep', 'init-wrong-locator');
    await cp(nestedInitDir, wrongLocatorDir, { recursive: true });
    await rm(join(wrongLocatorDir, 'pnpm-lock.yaml'), { force: true });
    const wrongManifest = JSON.parse(originalInitManifest.toString('utf8'));
    wrongManifest.dependencies[artifact.name] = `file:../../../alt-releases/${archiveFilename}`;
    const wrongManifestBytes = Buffer.from(`${JSON.stringify(wrongManifest, null, 2)}\n`);
    await writeFile(join(wrongLocatorDir, 'package.json'), wrongManifestBytes);
    const wrongResult = await runPackedConsumer({
      ...options,
      artifact: releaseArtifact,
      source: wrongLocatorDir,
      name: 'init-wrong-locator',
      manifestMode: 'bound-archive',
    });
    if (wrongResult.failed?.name !== 'resolve from artifact') {
      throw new Error(
        `expected wrong-locator bound-archive control to fail at "resolve from artifact", got ${wrongResult.failed?.name ?? '(passed)'}:\n${wrongResult.failed?.output ?? ''}`,
      );
    }
    if (!(await readFile(join(wrongLocatorDir, 'package.json'))).equals(wrongManifestBytes)) {
      throw new Error('wrong-locator bound-archive control rewrote package.json');
    }
    console.log('✓ bound-archive refused an identically versioned archive reached by a different locator');

    // Bound-archive negative control 2: genuine lock passes lockedArtifact, while a lock
    // retaining archive A's unchanged relative importer specifier and SHA-512 integrity
    // with resolution.tarball pointing to byte-identical copy B is rejected.
    const genuineLock = await readPnpmLock(nestedInitDir);
    lockedArtifact(nestedInitDir, releaseArtifact, genuineLock, { expectedSpecifier: expectedRelSpec });
    const swappedLock = structuredClone(genuineLock);
    const directRef = swappedLock.importers['.'].dependencies[artifact.name].version;
    const selected = selectedPackage(artifact.name, directRef, swappedLock);
    if (!selected) throw new Error('expected selected manifold package in genuine init-bound lock');
    selected.info.resolution.tarball = `file:../../../alt-releases/${archiveFilename}`;
    let swappedRejected = false;
    try {
      lockedArtifact(nestedInitDir, releaseArtifact, swappedLock, { expectedSpecifier: expectedRelSpec });
    } catch {
      swappedRejected = true;
    }
    if (!swappedRejected) {
      throw new Error('lockedArtifact failed to reject resolution.tarball pointing at byte-identical copy B');
    }
    console.log('✓ independent lock validator accepted genuine archive A lock and rejected resolution.tarball swap to byte-identical copy B');
  } finally {
    if (process.argv.includes('--keep')) console.log(`kept consumer proofs in ${workRoot}`);
    else await rm(workRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.stack);
    process.exitCode = 1;
  });
}
