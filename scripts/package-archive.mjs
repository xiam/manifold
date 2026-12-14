import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packManifold } from './lib/packed-consumer.mjs';
import { verifyArchiveBundle } from './lib/package-archive.mjs';
import { protectedTagEvidence, requireArchiveTag, requireProtectedTagEvidence, requireUnusedLegacyVersion } from './lib/release-eligibility.mjs';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const [action, ...args] = process.argv.slice(2);

try {
  if (action === 'with' && args.length > 0) {
    const work = await mkdtemp(join(tmpdir(), 'manifold-check-'));
    try {
      const destination = join(work, 'test');
      await packManifold({ repoRoot, destination, reuse: false });
      const child = spawnSync(args[0], args.slice(1), {
        stdio: 'inherit',
        env: { ...process.env, MANIFOLD_ARCHIVE_DIR: destination },
      });
      if (child.error) throw child.error;
      process.exitCode = child.status ?? 1;
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  } else if (action === 'check-tag' && args.length === 1) {
    const manifest = JSON.parse(await readFile(join(repoRoot, 'packages', 'engine', 'package.json'), 'utf8'));
    requireArchiveTag(manifest.version, args[0]);
  } else if (action === 'retain' && args.length === 1) {
    const artifact = await verifyArchiveBundle({ repoRoot, destination: args[0] });
    const evidence = protectedTagEvidence(artifact, process.env);
    await writeFile(join(args[0], 'protected-tag.json'), `${JSON.stringify(evidence, null, 2)}\n`, { flag: 'wx' });
    console.log(`Retained ${evidence.tag} for CI job ${evidence.job}, sha256 ${artifact.sha256}`);
  } else if (['check-legacy-version', 'check-release-eligibility'].includes(action) && args.length === 2) {
    const artifact = await verifyArchiveBundle({ repoRoot, destination: args[0] });
    requireArchiveTag(artifact.version, args[1]);
    if (action === 'check-release-eligibility') {
      const retained = await readFile(join(args[0], 'protected-tag.json'), 'utf8').catch((error) => {
        if (error.code === 'ENOENT') throw new Error('a test archive has no protected-tag retention evidence');
        throw error;
      });
      requireProtectedTagEvidence(artifact, args[1], JSON.parse(retained));
    }
    if (!await requireUnusedLegacyVersion(artifact.version)) {
      throw new Error(`version ${artifact.version} is already recorded in the legacy registry`);
    }
    console.log(`Legacy registry evidence permits v${artifact.version}. Check the owner-selected GitHub repository before release.`);
  } else if (['pack', 'verify'].includes(action) && args.length === 1) {
    const options = { repoRoot, destination: args[0] };
    const artifact = action === 'pack'
      ? await packManifold({ ...options, reuse: false })
      : await verifyArchiveBundle(options);
    console.log(`${artifact.name}@${artifact.version}: ${artifact.files.length} files, ${artifact.size} bytes, sha256 ${artifact.sha256}`);
  } else {
    throw new Error('usage: package-archive.mjs (pack|verify|retain) DIRECTORY | with COMMAND [ARGS...] | check-tag TAG | (check-legacy-version|check-release-eligibility) DIRECTORY TAG');
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
