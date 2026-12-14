/**
 * The executable consumer manual.
 *
 * The manual under docs/manual/ is instructions, and this script follows them:
 *
 *   1. Static: parse every marked fenced block (scripts/lib/manual.mjs), and
 *      refuse unmarked blocks, malformed markers, missing or stale ids, stale
 *      includes and excerpts, literal credentials, a compatibility level that
 *      disagrees with the package, shell syntax in documented commands, relative
 *      links that do not resolve, and an illustrative CI recipe whose YAML or
 *      commands disagree with the tutorial.
 *   2. Executable clean-room bootstrap: start in an empty isolated directory
 *      outside every repository/workspace (no ancestor node_modules) with the
 *      manifold registry unavailable; place the verified release archive bundle
 *      in `releases/`; run the documented unpacked `manifold init` command
 *      (run "init"); validate the generated `package.json` (with its relative
 *      `file:` archive locator intact) and `pnpm-workspace.yaml` against the
 *      fixture and `consumer-pins.json`; stage ONLY the documented post-init
 *      tutorial additions (`manual:file` + `manual:include`) on top; validate
 *      and install via `runPackedConsumer(..., { manifestMode: 'bound-archive' })`
 *      leaving `package.json` bytes untouched; and run the documented `ci`
 *      sequence and verify frozen reinstall leaves `pnpm-lock.yaml` unchanged.
 *   3. Negative controls, each a mutation of the manual's *text*:
 *      - breaking the `init` scaffold path (proving `check:guide` truly exercises
 *        `manifold init`);
 *      - the tutorial's TypeScript configuration removed (`tsconfig.json`);
 *      - a documented reference broken (`#kestrel-restore`);
 *      - a documented command broken (`pnpm run verfy`);
 *      plus static controls for a stale include, a missing recipe id, a
 *      lock-only violation, and illustrative CI recipe drift.
 *   3a. The figures, in the installed tutorial: run
 *      "figures" (`pnpm exec manifold figures bootstrap/build/check`) reproduces
 *      the committed figures and provenance byte for byte, and a theme changed
 *      without a rebuild fails `manifold figures check`.
 *   4. Archive-first `manifold upgrade` (run "upgrade"): in an installed
 *      sibling copy next to `releases/`, `--dry-run` changes nothing, and the
 *      upgrade + frozen build + verify passes with a valid standalone lock graph
 *      bound to the verified archive realpath and SHA-512 integrity.
 *   5. Manual / legacy resolution gate: run "candidate"
 *      passes from a copy with nothing installed and stops at its lock-only line
 *      with ERR_PNPM_PEER_DEP_ISSUES over a stale install against an
 *      incompatible candidate; run "retrieve" reads `consumer-pins.json` out of
 *      the tarball with nothing installed.
 *
 * Run from the repository root: `pnpm run check:guide`. `--keep` leaves the
 * temporary directory and prints its path.
 */

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkRecipe, checkRelativeLinks, literalCredentials, loadManual } from './lib/manual.mjs';
import { peerMismatch } from './lib/consumer-pins.mjs';
import {
  CONSUMER_CONFIG,
  editPackedManifest,
  ISOLATED_NPMRC,
  lockedArtifact,
  makeWorkRoot,
  packManifold,
  runConsumerSteps,
  runPackedConsumer,
} from './lib/packed-consumer.mjs';
import { checkStandaloneGraph, describeGraph, readPnpmLock } from './lib/pnpm-lock.mjs';

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const MANUAL_DIR = 'docs/manual';
export const TUTORIAL = `${MANUAL_DIR}/getting-started.md`;
/** The legacy post chapter keeps unmarked blocks; it is not executed (see its banner). */
const UNSTRICT = new Set([`${MANUAL_DIR}/posts.md`]);
/**
 * Prose outside the manual whose relative links must resolve, besides every
 * Markdown file under docs/ (walked, so a new document is covered without an
 * edit here).
 */
const LINKED = ['README.md', 'CONTRIBUTING.md', 'SECURITY.md', 'CHANGELOG.md', 'examples/project-site/README.md', 'packages/engine/README.md'];

async function linkedProse(repoRoot) {
  const docs = (await readdir(join(repoRoot, 'docs'), { recursive: true }))
    .map((rel) => `docs/${rel.split('\\').join('/')}`)
    .filter((rel) => rel.endsWith('.md') && !rel.startsWith(`${MANUAL_DIR}/`) && !rel.startsWith('docs/internal/'));
  return [...docs.sort(), ...LINKED.filter((file) => existsSync(join(repoRoot, file)))];
}
const FIXTURE = 'examples/project-site';

/** The lock-only pair that opens run "candidate" (#9, D5a). */
export const CANDIDATE_RESOLVE = ['pnpm install --lockfile-only --no-frozen-lockfile'];
/** `pnpm pack`'s file name for a scoped package: `@scope/name` -> `scope-name-<version>.tgz`. */
export const tarballName = (name, version) => `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
/** Clean-room unpacked `manifold init` command sequence (run "init", #64). */
export const initCommands = (name, version) => [
  'mkdir -p .manifold-init',
  `tar -xzf releases/${tarballName(name, version)} -C .manifold-init`,
  `node .manifold-init/package/dist/cli.js init kestrel-site --archive releases/${tarballName(name, version)} --theme ledger --title Kestrel --site https://kestrel.example --math`,
];
/** Archive-first `manifold upgrade` command sequence (run "upgrade", #64). */
export const upgradeCommands = (name, version, ci) => [
  `pnpm exec manifold upgrade ../releases/${tarballName(name, version)} --dry-run`,
  `pnpm exec manifold upgrade ../releases/${tarballName(name, version)}`,
  ...ci,
];
/** Run "retrieve" at a version: read consumer-pins.json directly out of the verified release tarball. */
export const retrievalCommands = (name, version) => [
  `tar -xOzf releases/${tarballName(name, version)} package/consumer-pins.json`,
];

const out = (line = '') => process.stdout.write(`${line}\n`);
const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;
const tail = (text, n = 3000) => (text.length > n ? `…${text.slice(-n)}` : text);

/** Every manual file, repository-relative, with its text. */
export async function readManual(repoRoot = REPO_ROOT) {
  const manual = new Map();
  for (const name of (await readdir(join(repoRoot, MANUAL_DIR))).sort()) {
    if (name.endsWith('.md')) manual.set(`${MANUAL_DIR}/${name}`, await readFile(join(repoRoot, MANUAL_DIR, name), 'utf8'));
  }
  return manual;
}

const strictFiles = (manual) => new Set([...manual.keys()].filter((f) => !UNSTRICT.has(f)));

/**
 * Load and statically validate the manual. Returns the loaded tutorial and
 * every problem found; an empty `problems` is the static half passing.
 */
export async function validateManual(manual, repoRoot = REPO_ROOT) {
  const loaded = await loadManual({ manual, tutorial: TUTORIAL, strict: strictFiles(manual), repoRoot });
  const problems = [...loaded.problems];
  const readJson = async (path) => JSON.parse(await readFile(join(repoRoot, path), 'utf8'));
  const engine = await readJson('packages/engine/package.json');
  const fixture = await readJson(`${FIXTURE}/package.json`);

  // The compatibility level is the package version the manual is pinned to.
  if (loaded.compat !== undefined && loaded.compat !== engine.version) {
    problems.push(`manual:compat version="${loaded.compat}" but packages/engine is ${engine.version} — a version bump moves the manual too`);
  }

  // `package.json` and `pnpm-workspace.yaml` come directly from `manifold init`
  // with the relative `file:` archive locator intact; post-init tutorial blocks
  // must not replace them.
  for (const generated of ['package.json', CONSUMER_CONFIG]) {
    if (loaded.files.has(generated) || loaded.includes.some(({ to }) => to === generated)) {
      problems.push(`tutorial must let manifold init generate ${generated} rather than overwriting it`);
    }
  }

  // Public manual blocks must never carry private registry routing or auth lines.
  for (const block of loaded.blocks) {
    if (/_authToken|@maquinista-dev:registry=/.test(block.body)) {
      problems.push(`${block.file}:${block.line}: public manual block must not carry private registry routing or auth lines`);
    }
  }

  // Documented commands run as plain argv (no shell), so shell syntax would be
  // run as something other than what the reader runs. Refuse it.
  for (const [id, commands] of loaded.runs) {
    for (const command of commands) {
      if (/[|&;<>$`'"\\*?(){}]/.test(command)) problems.push(`run "${id}": "${command}" uses shell syntax; documented commands are plain argv`);
    }
  }

  const ignored = loaded.files.get('.gitignore');
  if (ignored !== '/node_modules/\n/dist/\n/.astro/\n') {
    problems.push('tutorial .gitignore must ignore only the root install and build directories; keep pnpm-lock.yaml tracked');
  }

  const init = loaded.runs.get('init');
  if (init && loaded.compat) {
    const expected = initCommands(engine.name, loaded.compat);
    if (JSON.stringify(init) !== JSON.stringify(expected)) {
      problems.push(`run "init" is ${JSON.stringify(init)}; at the manual's compatibility level it must be ${JSON.stringify(expected)}`);
    }
  }

  const bootstrap = loaded.runs.get('bootstrap');
  const bootstrapCommand = 'pnpm install --no-frozen-lockfile';
  if (bootstrap && JSON.stringify(bootstrap) !== JSON.stringify([bootstrapCommand])) {
    problems.push(`run "bootstrap" is ${JSON.stringify(bootstrap)}; the runner performs ${bootstrapCommand}`);
  }
  const ci = loaded.runs.get('ci');
  const frozen = 'pnpm install --frozen-lockfile';
  if (ci && ci[0] !== frozen) problems.push(`run "ci" must start with ${frozen} (from the committed lockfile)`);

  const upgrade = loaded.runs.get('upgrade');
  if (upgrade && ci && loaded.compat) {
    const expected = upgradeCommands(engine.name, loaded.compat, ci);
    if (JSON.stringify(upgrade) !== JSON.stringify(expected)) {
      problems.push(`run "upgrade" is ${JSON.stringify(upgrade)}; at the manual's compatibility level it must be ${JSON.stringify(expected)}`);
    }
  }

  const candidate = loaded.runs.get('candidate');
  if (candidate && ci) {
    const expected = [...CANDIDATE_RESOLVE, ...ci];
    if (JSON.stringify(candidate) !== JSON.stringify(expected)) {
      problems.push(`run "candidate" is ${JSON.stringify(candidate)}; it must resolve lock-only before run "ci": ${JSON.stringify(expected)}`);
    }
  }
  // Retrieval (#9, D2): the exact version's tarball, then one file out of it.
  const retrieve = loaded.runs.get('retrieve');
  if (retrieve && loaded.compat) {
    const expected = retrievalCommands(engine.name, loaded.compat);
    if (JSON.stringify(retrieve) !== JSON.stringify(expected)) {
      problems.push(`run "retrieve" is ${JSON.stringify(retrieve)}; at the manual's compatibility level it must be ${JSON.stringify(expected)}`);
    }
  }
  // Every restatement equals the run it names — `ci` (the provider-neutral
  // sequence) and, since #9, any other consumed run a chapter restates.
  for (const [of, restated] of loaded.commands) {
    const executed = loaded.runs.get(of);
    if (!executed || JSON.stringify(restated) === JSON.stringify(executed)) continue;
    const what = of === 'ci' ? 'the provider-neutral sequence' : `the manual:commands restatement of run "${of}"`;
    problems.push(`${what} ${JSON.stringify(restated)} differs from run "${of}" ${JSON.stringify(executed)}`);
  }
  if (ci && loaded.recipe && loaded.compat) {
    problems.push(
      ...checkRecipe(loaded.recipe.body, {
        commands: ci,
        nodeFloor: fixture.engines.node,
        pnpmVersion: fixture.packageManager.split('@')[1],
        version: loaded.compat,
        tarball: tarballName(engine.name, loaded.compat),
      }),
    );
  }

  // No literal credential anywhere in the manual's blocks (including skip blocks).
  for (const block of loaded.blocks) {
    for (const found of literalCredentials(block.body)) problems.push(`${block.file}:${block.line}: literal credential: ${found}`);
  }

  // Relative links in the manual and its entrypoints resolve.
  for (const [file, text] of manual) problems.push(...(await checkRelativeLinks(text, file, repoRoot)));
  for (const file of await linkedProse(repoRoot)) {
    problems.push(...(await checkRelativeLinks(await readFile(join(repoRoot, file), 'utf8'), file, repoRoot)));
  }
  return { loaded, problems };
}

/** Stage a verified release archive bundle (`tgz` + `SHA256SUMS` + `SHA512SUMS` + `archive.json`). */
export async function stageReleaseBundle(dir, artifact) {
  await mkdir(dir, { recursive: true });
  const filename = tarballName(artifact.name, artifact.version);
  const dest = join(dir, filename);
  await copyFile(artifact.tarball, dest);
  const bytes = await readFile(dest);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const sha512Buf = createHash('sha512').update(bytes).digest();
  const sha512Hex = sha512Buf.toString('hex');
  const integrity = `sha512-${sha512Buf.toString('base64')}`;
  await writeFile(join(dir, 'SHA256SUMS'), `${sha256}  ${filename}\n`);
  await writeFile(join(dir, 'SHA512SUMS'), `${sha512Hex}  ${filename}\n`);
  await writeFile(
    join(dir, 'archive.json'),
    `${JSON.stringify({ name: artifact.name, version: artifact.version, file: filename, size: bytes.length, sha256, integrity }, null, 2)}\n`,
  );
  return { ...artifact, tarball: dest, size: bytes.length, sha256, integrity };
}

/**
 * Execute the documented clean-room `manifold init` sequence in a fresh empty
 * directory outside every repository/workspace, with `releases/` holding the
 * verified archive bundle.
 */
export async function scaffoldTutorial({ workRoot, artifact, init, name = 'bootstrap', npmrcPath, repoRoot = REPO_ROOT }) {
  const bootstrapDir = join(workRoot, name);
  await mkdir(bootstrapDir, { recursive: true });
  const releaseArtifact = await stageReleaseBundle(join(bootstrapDir, 'releases'), artifact);
  const run = await runConsumerSteps(bootstrapDir, init.map(step), { repoRoot, npmrcPath });
  return { bootstrapDir, siteDir: join(bootstrapDir, 'kestrel-site'), releaseArtifact, run };
}

/**
 * Validate the `manifold init`-generated `package.json` (with its relative
 * `file:` archive locator intact) and `pnpm-workspace.yaml` against the fixture
 * and `packages/engine/consumer-pins.json`.
 */
export async function validateInitManifest(siteDir, releaseArtifact, repoRoot = REPO_ROOT) {
  const problems = [];
  const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
  const fixture = await readJson(join(repoRoot, FIXTURE, 'package.json'));
  const pins = await readJson(join(repoRoot, 'packages', 'engine', 'consumer-pins.json'));
  const manifestPath = join(siteDir, 'package.json');
  if (!existsSync(manifestPath)) return ['manifold init did not generate package.json'];
  const manifest = await readJson(manifestPath);

  const expectedLocator = `file:../releases/${tarballName(releaseArtifact.name, releaseArtifact.version)}`;
  if (manifest.dependencies?.[releaseArtifact.name] !== expectedLocator) {
    problems.push(`init package.json binds ${JSON.stringify(manifest.dependencies?.[releaseArtifact.name])}, expected ${JSON.stringify(expectedLocator)}`);
  }
  if (manifest.packageManager !== fixture.packageManager || manifest.packageManager !== pins.resolver) {
    problems.push(`init packageManager ${JSON.stringify(manifest.packageManager)} disagrees with ${fixture.packageManager} / ${pins.resolver}`);
  }
  if (manifest.engines?.node !== fixture.engines?.node) {
    problems.push(`init engines.node ${JSON.stringify(manifest.engines?.node)} disagrees with fixture ${fixture.engines?.node}`);
  }
  const expectedDeps = { ...pins.peers, ...pins.proven, ...pins.recipes.math };
  for (const [pkg, version] of Object.entries(expectedDeps)) {
    if (manifest.dependencies?.[pkg] !== version) {
      problems.push(`init dependencies.${pkg} is ${JSON.stringify(manifest.dependencies?.[pkg])}, expected ${version}`);
    }
    if (fixture.dependencies?.[pkg] !== version) {
      problems.push(`fixture dependencies.${pkg} (${fixture.dependencies?.[pkg]}) disagrees with consumer-pins (${version})`);
    }
  }
  if (JSON.stringify(manifest.devDependencies ?? {}) !== JSON.stringify(fixture.devDependencies ?? {})) {
    problems.push(`init devDependencies ${JSON.stringify(manifest.devDependencies)} differ from ${FIXTURE}'s ${JSON.stringify(fixture.devDependencies)}`);
  }
  const actualWorkspace = (await readFile(join(siteDir, CONSUMER_CONFIG), 'utf8')).trim();
  const expectedWorkspace = (await readFile(join(repoRoot, FIXTURE, CONSUMER_CONFIG), 'utf8')).trim();
  if (actualWorkspace !== expectedWorkspace) {
    problems.push(`init ${CONSUMER_CONFIG} differs from ${FIXTURE}/${CONSUMER_CONFIG}`);
  }
  return problems;
}

/** Write the tutorial's post-init files into `dir`: its own blocks, then its explicit includes. */
export async function materialize(loaded, dir, repoRoot = REPO_ROOT) {
  await mkdir(dir, { recursive: true });
  for (const [path, body] of loaded.files) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), body);
  }
  for (const { from, to, directory } of loaded.includes) {
    await mkdir(dirname(join(dir, to)), { recursive: true });
    await cp(join(repoRoot, from), join(dir, to), { recursive: Boolean(directory) });
  }
}

/** Every file below `dir`, as POSIX paths relative to it. */
async function filesBelow(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join('/'));
}

/** The tutorial's file set: path -> content (included files read from the repository). */
async function fileSet(loaded, repoRoot = REPO_ROOT) {
  const set = new Map(loaded.files);
  for (const { from, to, directory } of loaded.includes) {
    if (!directory) set.set(to, await readFile(join(repoRoot, from), 'utf8'));
    else for (const file of await filesBelow(join(repoRoot, from))) set.set(`${to}/${file}`, await readFile(join(repoRoot, from, file), 'utf8'));
  }
  return set;
}

/**
 * Apply the difference between two tutorial file sets to an installed copy,
 * and return a function that undoes it.
 */
async function applyDifference(dir, before, after) {
  const undo = [];
  for (const [path, body] of after) {
    if (before.get(path) === body) continue;
    const target = join(dir, path);
    const old = before.get(path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, body);
    undo.push(() => (old === undefined ? rm(target, { force: true }) : writeFile(target, old)));
  }
  for (const [path, body] of before) {
    if (after.has(path)) continue;
    const target = join(dir, path);
    await rm(target, { force: true });
    undo.push(() => writeFile(target, body));
  }
  return async () => {
    for (const step of undo.reverse()) await step();
  };
}

/** A documented command, executed as argv. */
const step = (command) => ({ name: command, command: command.split(' ') });

/** Replace `from` with `to` in one manual file's text, refusing a no-op edit. */
function mutate(manual, file, from, to) {
  const text = manual.get(file);
  if (!text.includes(from)) throw new Error(`control edit target ${JSON.stringify(from)} not found in ${file}`);
  return new Map([...manual, [file, text.replace(from, to)]]);
}

function control(label, result, { steps, expect }) {
  const { failed } = result;
  if (failed && steps.includes(failed.name) && expect.test(failed.output)) {
    out(`  ✓ ${label}: failed at "${failed.name}" as required`);
    return [];
  }
  const what = failed
    ? `failed at "${failed.name}", expected one of ${steps.join(' / ')} matching ${expect}:\n${tail(failed.output, 1500)}`
    : 'passed — the control did not detect the break';
  out(`  ✗ ${label}: ${what.split('\n')[0]}`);
  return [`${label}: ${what}`];
}

function staticControl(label, problems, expect) {
  const caught = problems.some((p) => expect.test(p));
  out(`  ${caught ? '✓' : '✗'} ${label}: ${caught ? 'reported as required' : 'NOT reported'}`);
  return caught ? [] : [`${label}: not reported; problems were ${JSON.stringify(problems)}`];
}

async function main() {
  const keep = process.argv.includes('--keep');
  const started = Date.now();
  const manual = await readManual();
  const findings = [];

  out('Static — markers, ids, includes, excerpts, pins, links, and the CI recipe');
  const { loaded, problems } = await validateManual(manual);
  if (problems.length > 0) {
    for (const p of problems) out(`  ✗ ${p}`);
    return finish(problems, started);
  }
  const ci = loaded.runs.get('ci');
  out(
    `  ✓ ${manual.size} manual files, ${loaded.blocks.length} fenced blocks, all marked; ` +
      `tutorial: manifold init + ${loaded.files.size} written files + ${loaded.includes.length} included fixture files`,
  );
  out(`  ✓ recipe parses, keeps dist/, and runs exactly: ${ci.join(' → ')}`);

  out('\nStatic controls — each must be reported');
  findings.push(
    ...staticControl(
      'an include naming a fixture file that does not exist',
      (await validateManual(mutate(manual, TUTORIAL, 'src/lib/components.ts\n', 'src/lib/components.ts\nsrc/lib/removed.ts\n'))).problems,
      /stale include — examples\/project-site\/src\/lib\/removed\.ts does not exist/,
    ),
    ...staticControl(
      'the recipe marker removed (a missing id)',
      (await validateManual(mutate(manual, `${MANUAL_DIR}/publishing.md`, '<!-- manual:recipe id="github-actions" -->', '<!-- manual:skip reason="control" -->'))).problems,
      /missing manual:recipe "github-actions"/,
    ),
    ...staticControl(
      'the upgrade check replacing lock-only resolution with a full install',
      (await validateManual(mutate(manual, `${MANUAL_DIR}/upgrading.md`, 'pnpm install --lockfile-only --no-frozen-lockfile\n', 'pnpm install --no-frozen-lockfile\n'))).problems,
      /run "candidate" is .* it must resolve lock-only/,
    ),
    ...staticControl(
      'the recipe running a command the tutorial does not',
      (await validateManual(mutate(manual, `${MANUAL_DIR}/publishing.md`, '          pnpm run verify\n', '          pnpm run verify\n          pnpm test\n'))).problems,
      /recipe script .* differs from the exercised sequence/,
    ),
  );
  if (findings.length > 0) return finish(findings, started);

  const workRoot = await makeWorkRoot('manifold-guide-');
  const npmrcPath = join(workRoot, 'isolated.npmrc');
  await writeFile(npmrcPath, ISOLATED_NPMRC);
  try {
    out('\nPacking manifold');
    const artifact = await packManifold({ repoRoot: REPO_ROOT, destination: join(workRoot, 'pack') });
    out(`  ✓ ${artifact.name}@${artifact.version}`);

    out('\nClean-room bootstrap — unpacked manifold init in an empty isolated directory');
    const init = loaded.runs.get('init');
    const scaffold = await scaffoldTutorial({ workRoot, artifact, init, name: 'bootstrap', npmrcPath });
    out(`  ${scaffold.run.failed ? '✗' : '✓'} run "init": ${scaffold.run.steps.map((s) => `${s.name} ${s.ok ? seconds(s.ms) : 'FAILED'}`).join(', ')}`);
    if (scaffold.run.failed) {
      return finish([`run "init": "${scaffold.run.failed.name}" failed:\n${tail(scaffold.run.failed.output)}`], started, workRoot, keep);
    }
    const initProblems = await validateInitManifest(scaffold.siteDir, scaffold.releaseArtifact);
    if (initProblems.length > 0) {
      return finish(initProblems.map((p) => `init manifest: ${p}`), started, workRoot, keep);
    }
    const initManifestBytes = await readFile(join(scaffold.siteDir, 'package.json'));
    const initWorkspaceBytes = await readFile(join(scaffold.siteDir, CONSUMER_CONFIG));
    out('  ✓ manifold init generated valid package.json (intact relative file: locator) and pnpm-workspace.yaml');

    // Stage ONLY the documented post-init tutorial additions on top of the scaffolded project.
    await rm(join(scaffold.siteDir, 'src'), { recursive: true, force: true });
    await materialize(loaded, scaffold.siteDir);
    if (!(await readFile(join(scaffold.siteDir, 'package.json'))).equals(initManifestBytes)) {
      return finish(['staging post-init tutorial files unexpectedly altered init package.json'], started, workRoot, keep);
    }
    if (!(await readFile(join(scaffold.siteDir, CONSUMER_CONFIG))).equals(initWorkspaceBytes)) {
      return finish([`staging post-init tutorial files unexpectedly altered init ${CONSUMER_CONFIG}`], started, workRoot, keep);
    }

    // Preserve an uninstalled sibling copy at the same relative depth to `releases/`
    // for run "candidate" from nothing.
    const freshDir = join(scaffold.bootstrapDir, 'candidate-fresh');
    await cp(scaffold.siteDir, freshDir, { recursive: true });

    out('\nThe tutorial, installed via bound-archive mode with init manifest untouched');
    out('  and, alongside it, the manual upgrade sequence (run "candidate") from a copy with nothing installed');
    const steps = ci.map(step);
    const candidate = loaded.runs.get('candidate');
    const [result, fresh] = await Promise.all([
      runPackedConsumer({
        source: scaffold.siteDir,
        artifact: scaffold.releaseArtifact,
        repoRoot: REPO_ROOT,
        workRoot,
        name: 'tutorial',
        manifestMode: 'bound-archive',
      }),
      candidateFromNothing({ dir: freshDir, candidate, npmrcPath }),
    ]);
    out(`  ${result.failed ? '✗' : '✓'} tutorial: ${result.steps.map((s) => `${s.name} ${s.ok ? seconds(s.ms) : 'FAILED'}`).join(', ')}`);
    out(`  ${fresh.failed ? '✗' : '✓'} candidate, no install: ${fresh.steps.map((s) => `${s.name} ${s.ok ? seconds(s.ms) : 'FAILED'}`).join(', ')}`);
    if (result.failed) {
      return finish([`tutorial: "${result.failed.name}" failed:\n${tail(result.failed.output)}`], started, workRoot, keep);
    }
    if (!(await readFile(join(result.dir, 'package.json'))).equals(initManifestBytes)) {
      return finish(['tutorial: bound-archive install modified init package.json bytes'], started, workRoot, keep);
    }
    if (fresh.failed) findings.push(`run "candidate" from a copy with nothing installed: "${fresh.failed.name}" failed:\n${tail(fresh.failed.output)}`);

    const lockfile = join(result.dir, 'pnpm-lock.yaml');
    const before = await readFile(lockfile);
    const repeated = await runConsumerSteps(result.dir, steps, { repoRoot: REPO_ROOT, npmrcPath });
    out(`  ${repeated.failed ? '✗' : '✓'} tutorial after frozen reinstall: ${repeated.steps.map((s) => `${s.name} ${s.ok ? seconds(s.ms) : 'FAILED'}`).join(', ')}`);
    if (repeated.failed) {
      return finish([`tutorial: "${repeated.failed.name}" failed:\n${tail(repeated.failed.output)}`], started, workRoot, keep);
    }
    if (!(await readFile(lockfile)).equals(before)) findings.push('tutorial: a frozen reinstall changed pnpm-lock.yaml');

    out('\nNegative controls — each a mutation of the manual text');
    // Control 0 (#64): break the documented `init` scaffold path in getting-started.md.
    {
      const brokenInitManual = mutate(manual, TUTORIAL, '--theme ledger', '--theme unknown-theme');
      const { loaded: brokenLoaded, problems: initStaticProblems } = await validateManual(brokenInitManual);
      findings.push(...staticControl('the init scaffold path broken (static)', initStaticProblems, /run "init" is .*compatibility level/));
      const brokenInit = brokenLoaded.runs.get('init');
      const brokenScaffold = await scaffoldTutorial({ workRoot, artifact, init: brokenInit, name: 'bootstrap-broken-init', npmrcPath });
      findings.push(
        ...control('the init scaffold path broken (dynamic)', brokenScaffold.run, {
          steps: [brokenInit.at(-1)],
          expect: /unknown-theme|unsupported theme/i,
        }),
      );
    }

    const baseline = await fileSet(loaded);
    const runControl = async (label, mutated, expectation) => {
      const { loaded: next, problems: staticProblems } = await validateManual(mutated);
      const unexpected = staticProblems.filter((p) => !expectation.staticExpect?.test(p));
      if (unexpected.length > 0) {
        findings.push(`${label}: the mutated manual has unexpected static problems, so the control proves nothing: ${unexpected.join('; ')}`);
        return;
      }
      if (expectation.staticExpect) findings.push(...staticControl(`${label} (static)`, staticProblems, expectation.staticExpect));
      const after = await fileSet(next);
      const restore = await applyDifference(result.dir, baseline, after);
      try {
        const nextCi = next.runs.get('ci');
        let from = nextCi.findIndex((c, i) => c !== ci[i]);
        if (from === -1) from = nextCi.indexOf(expectation.from);
        const outcome = await runConsumerSteps(result.dir, nextCi.slice(from).map(step), { repoRoot: REPO_ROOT, npmrcPath });
        findings.push(...control(label, outcome, expectation));
      } finally {
        await restore();
      }
    };
    await runControl(
      "the tutorial's TypeScript configuration removed",
      mutate(manual, TUTORIAL, '<!-- manual:file path="tsconfig.json" -->', '<!-- manual:skip reason="control: tsconfig removed" -->'),
      {
        from: 'pnpm run check',
        steps: ['pnpm run check'],
        expect: /Specified tsconfig file .*tsconfig\.json.* does not exist|Cannot find module '@maquinista-dev\/manifold\/|ts\(2307\)/,
        staticExpect: /missing manual:file "tsconfig\.json"/,
      },
    );
    await runControl(
      'a documented reference broken (a related: fragment the target page does not render)',
      mutate(manual, TUTORIAL, '/manual/reference/commands/#kestrel-list', '/manual/reference/commands/#kestrel-restore'),
      { from: 'pnpm run build', steps: ['pnpm run verify'], expect: /#kestrel-restore/ },
    );
    await runControl(
      'a documented command broken (the conformance script misnamed)',
      mutate(manual, TUTORIAL, 'pnpm run build\npnpm run verify\n', 'pnpm run build\npnpm run verfy\n'),
      {
        from: 'pnpm run verfy',
        steps: ['pnpm run verfy'],
        expect: /Missing script:\s+"?verfy/,
        staticExpect: /(provider-neutral sequence|recipe script) .*differs from|run "(candidate|upgrade)" is/,
      },
    );

    out('\nThe figures (run "figures") — bootstrap, the offline build, the provenance check');
    findings.push(...(await figuresRun({ dir: result.dir, commands: loaded.runs.get('figures'), npmrcPath })));

    out('\nArchive-first upgrade (run "upgrade") — dry-run, verified upgrade, lock-graph & artifact binding');
    findings.push(
      ...(await upgradeRun({
        dir: result.dir,
        artifact,
        releaseArtifact: scaffold.releaseArtifact,
        workRoot,
        commands: loaded.runs.get('upgrade'),
        npmrcPath,
      })),
    );

    out('\nThe manual upgrade check against a stale install, and legacy retrieval without one');
    findings.push(...(await candidateOverStaleInstall({ dir: result.dir, artifact: scaffold.releaseArtifact, workRoot, candidate, npmrcPath })));
    findings.push(...(await retrieval({ artifact: scaffold.releaseArtifact, workRoot, retrieve: loaded.runs.get('retrieve'), npmrcPath })));
  } finally {
    if (!keep) await rm(workRoot, { recursive: true, force: true });
  }
  return finish(findings, started, workRoot, keep);
}

/**
 * Run "figures" in the installed tutorial (#34, #64): the binary download,
 * then the offline build, then the staleness check via `pnpm exec manifold figures`.
 */
async function figuresRun({ dir, commands, npmrcPath }) {
  const findings = [];
  const run = await runConsumerSteps(dir, commands.map(step), { repoRoot: REPO_ROOT, npmrcPath });
  out(`  ${run.failed ? '✗' : '✓'} ${run.steps.map((s) => `${s.name} ${s.ok ? seconds(s.ms) : 'FAILED'}`).join(', ')}`);
  if (run.failed) return [`run "figures": "${run.failed.name}" failed:\n${tail(run.failed.output)}`];
  const fixture = join(REPO_ROOT, 'examples', 'project-site');
  const spec = JSON.parse(await readFile(join(fixture, 'figures', 'figures.json'), 'utf8'));
  const differ = [];
  for (const { output } of spec.figures) {
    if (!(await readFile(join(dir, output))).equals(await readFile(join(fixture, output)))) differ.push(output);
  }
  const comparable = async (root) => {
    const { typst } = JSON.parse(await readFile(join(root, 'diagrams', 'provenance.json'), 'utf8'));
    return JSON.stringify({ ...typst, generator: { ...typst.generator, platform: undefined, binarySha256: undefined } });
  };
  if ((await comparable(dir)) !== (await comparable(fixture))) differ.push('diagrams/provenance.json');
  if (differ.length > 0) findings.push(`run "figures": the tutorial's build differs from the committed ${differ.join(', ')}`);
  out(`  ${differ.length === 0 ? '✓' : '✗'} the build reproduces the ${spec.figures.length} committed figures and their provenance`);
  const theme = join(dir, 'figures', 'theme.typ');
  const before = await readFile(theme, 'utf8');
  await writeFile(theme, `${before}\n#let unused = 1\n`);
  const checkCmd = commands.at(-1);
  try {
    findings.push(
      ...control('the theme changed without a rebuild', await runConsumerSteps(dir, [step(checkCmd)], { repoRoot: REPO_ROOT, npmrcPath }), {
        steps: [checkCmd],
        expect: /figures\/theme\.typ: the theme changed since the figures were built \(stale provenance\)/,
      }),
    );
  } finally {
    await writeFile(theme, before);
  }
  return findings;
}

/**
 * Run "upgrade" (#64) in the installed tutorial against a **distinct** verified
 * candidate archive staged into `../releases/` (same version and peer pins so
 * the documented filename matches, but genuinely different archive bytes and
 * SHA-512 integrity). Proves that:
 *   1. `--dry-run` leaves `package.json` and `pnpm-lock.yaml` (carrying the
 *      original archive's integrity) byte-for-byte untouched;
 *   2. the applied upgrade moves `pnpm-lock.yaml`'s `resolution.integrity` to
 *      the new candidate's SHA-512, passes `checkStandaloneGraph` and
 *      `lockedArtifact`, and passes `pnpm install --frozen-lockfile`, `check`,
 *      `build`, and `verify`.
 * Restores the original release bundle in `../releases/` afterwards.
 */
async function upgradeRun({ dir, artifact, releaseArtifact, workRoot, commands, npmrcPath }) {
  const manifestPath = join(dir, 'package.json');
  const lockPath = join(dir, 'pnpm-lock.yaml');
  const releasesDir = dirname(releaseArtifact.tarball);
  const distinctPacked = await editPackedManifest(
    artifact,
    (m) => {
      m['//guideUpgradeCandidate'] = 'distinct-verified-candidate';
    },
    workRoot,
  );
  if (distinctPacked.integrity === releaseArtifact.integrity) {
    return ['run "upgrade": distinct candidate archive unexpectedly shared the original SHA-512 integrity'];
  }
  const distinctCandidate = await stageReleaseBundle(releasesDir, distinctPacked);
  const manifestBefore = await readFile(manifestPath);
  const lockBefore = await readFile(lockPath);
  const expectedSpecifier = `file:../releases/${tarballName(releaseArtifact.name, releaseArtifact.version)}`;

  try {
    const dry = await runConsumerSteps(dir, [step(commands[0])], { repoRoot: REPO_ROOT, npmrcPath });
    if (dry.failed) {
      out(`  ✗ ${commands[0]} FAILED`);
      return [`run "upgrade" dry-run failed:\n${tail(dry.failed.output)}`];
    }
    if (!(await readFile(manifestPath)).equals(manifestBefore) || !(await readFile(lockPath)).equals(lockBefore)) {
      return ['run "upgrade" --dry-run modified package.json or pnpm-lock.yaml'];
    }
    // Confirm the lock still binds the original archive before applying.
    lockedArtifact(dir, releaseArtifact, await readPnpmLock(dir), { expectedSpecifier });

    const applied = await runConsumerSteps(dir, commands.slice(1).map(step), { repoRoot: REPO_ROOT, npmrcPath });
    const allSteps = [...dry.steps, ...applied.steps];
    out(`  ${applied.failed ? '✗' : '✓'} ${allSteps.map((s) => `${s.name} ${s.ok ? seconds(s.ms) : 'FAILED'}`).join(', ')}`);
    if (applied.failed) {
      return [`run "upgrade": "${applied.failed.name}" failed:\n${tail(applied.failed.output)}`];
    }

    const lockAfterBytes = await readFile(lockPath);
    if (lockAfterBytes.equals(lockBefore)) {
      return ['run "upgrade": pnpm-lock.yaml did not update to the distinct candidate archive integrity'];
    }
    const manifestAfter = JSON.parse(await readFile(manifestPath, 'utf8'));
    const lock = await readPnpmLock(dir);
    const graph = checkStandaloneGraph(lock, manifestAfter);
    if (!graph.ok) {
      return [`run "upgrade": standalone lock graph invalid:\n${describeGraph(graph).join('\n')}`];
    }
    lockedArtifact(dir, distinctCandidate, lock, { expectedSpecifier });
    out(`  ✓ dry-run left original lock untouched; applied upgrade bound new candidate SHA-512 (${graph.nested.length} nested versions)`);
    return [];
  } finally {
    await stageReleaseBundle(releasesDir, artifact);
  }
}

/**
 * Run "candidate" from a copy of the scaffolded tutorial with no node_modules
 * and no lockfile, placed at the same sibling depth next to `releases/` so its
 * bound `file:../releases/...` locator stays intact (#9, D5a scenario 1; #64).
 */
async function candidateFromNothing({ dir, candidate, npmrcPath }) {
  for (const absent of ['node_modules', 'pnpm-lock.yaml']) {
    if (existsSync(join(dir, absent))) throw new Error(`candidate-fresh precondition: ${absent} exists`);
  }
  return runConsumerSteps(dir, candidate.map(step), { repoRoot: REPO_ROOT, npmrcPath });
}

/**
 * Run "candidate" in the installed tutorial copy after pointing its manifold
 * dependency at an INCOMPATIBLE candidate: the packed artifact with its
 * remark-math peer moved to a version the tutorial's exact pin rejects. The
 * old install is still there; the first line must stop with a peer error naming
 * the moved peer, and change nothing (#9, D5a scenario 2).
 */
async function candidateOverStaleInstall({ dir, artifact, workRoot, candidate, npmrcPath }) {
  const moved = { peer: 'remark-math', to: '5.1.1' };
  const incompatible = await editPackedManifest(artifact, (m) => (m.peerDependencies[moved.peer] = moved.to), workRoot);
  const installed = join(dir, 'node_modules', ...artifact.name.split('/'), 'package.json');
  if (!existsSync(installed)) throw new Error('stale-install precondition: the tutorial copy has no installed manifold');
  const manifestPath = join(dir, 'package.json');
  const manifest = await readFile(manifestPath, 'utf8');
  const lock = await readFile(join(dir, 'pnpm-lock.yaml'), 'utf8');
  const parsed = JSON.parse(manifest);
  parsed.dependencies[artifact.name] = `file:${incompatible.tarball}`;
  await writeFile(manifestPath, `${JSON.stringify(parsed, null, 2)}\n`);
  const label = `run "candidate" over a stale install, against a candidate peering ${moved.peer}@${moved.to}`;
  try {
    const outcome = await runConsumerSteps(dir, candidate.map(step), { repoRoot: REPO_ROOT, npmrcPath });
    const problems = control(label, outcome, { steps: [candidate[0]], expect: /ERR_PNPM_PEER_DEP_ISSUES/ });
    if (problems.length > 0) return problems;
    const previous = JSON.parse(await readFile(installed, 'utf8')).peerDependencies[moved.peer];
    if (!peerMismatch(outcome.failed.output, moved.peer, previous, moved.to, artifact.name)) {
      return [`${label}: pnpm did not name the moved peer ${moved.peer}@${moved.to} against ${previous}`];
    }
    out(`      pnpm named ${moved.peer}@${previous}, rejected by manifold's new constraint ${moved.to}`);
    if ((await readFile(join(dir, 'pnpm-lock.yaml'), 'utf8')) !== lock) return [`${label}: the refused resolution rewrote pnpm-lock.yaml`];
    if (!existsSync(installed)) return [`${label}: the refused resolution changed node_modules`];
    return [];
  } finally {
    await writeFile(manifestPath, manifest);
  }
}

/**
 * Run "retrieve" from an empty directory. Its first line packs the exact
 * version from the legacy private registry; the equivalent here is the
 * candidate tarball, under the same file name. Its second line runs as written.
 * The output must be the contract for that version, and nothing may be
 * installed (#9, D5a scenario 3).
 */
async function retrieval({ artifact, workRoot, retrieve, npmrcPath }) {
  const dir = join(workRoot, 'retrieve');
  await mkdir(join(dir, 'releases'), { recursive: true });
  const expected = tarballName(artifact.name, artifact.version);
  if (basename(artifact.tarball) !== expected) return [`retrieval: pnpm pack named the tarball ${basename(artifact.tarball)}, the manual says ${expected}`];
  await cp(artifact.tarball, join(dir, 'releases', expected));
  const outcome = await runConsumerSteps(dir, retrieve.map(step), { repoRoot: REPO_ROOT, npmrcPath });
  const label = 'run "retrieve": consumer-pins.json read from the candidate tarball, nothing installed';
  if (outcome.failed) return [`${label}: "${outcome.failed.name}" failed:\n${tail(outcome.failed.output)}`];
  let pins;
  try {
    pins = JSON.parse(outcome.steps[0].output);
  } catch (error) {
    return [`${label}: the output is not JSON: ${error.message}`];
  }
  const committed = JSON.parse(await readFile(join(REPO_ROOT, 'packages', 'engine', 'consumer-pins.json'), 'utf8'));
  const problems = [];
  if (pins.manifold !== artifact.version) problems.push(`${label}: manifold is ${pins.manifold}, packed ${artifact.version}`);
  if (JSON.stringify(pins) !== JSON.stringify(committed)) problems.push(`${label}: the shipped file differs from packages/engine/consumer-pins.json`);
  for (const installed of ['node_modules', 'pnpm-lock.yaml', 'package.json']) {
    if (existsSync(join(dir, installed))) problems.push(`${label}: ${installed} appeared`);
  }
  out(`  ${problems.length ? '✗' : '✓'} ${label}: manifold ${pins.manifold}, ${pins.obligations?.length} obligation(s)`);
  return problems;
}

function finish(findings, started, workRoot, keep) {
  out(`\nTotal ${seconds(Date.now() - started)}${keep && workRoot ? `; kept ${workRoot}` : ''}`);
  if (findings.length > 0) {
    process.stderr.write(`\n${findings.length} finding(s):\n${findings.map((f) => `  - ${f}`).join('\n')}\n`);
    process.exitCode = 1;
    return;
  }
  out('✓ the consumer manual runs: clean-room manifold init, bound-archive install, build, verify, figures, manifold upgrade, and every control pass as required.');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`check:guide failed: ${error?.stack ?? error}\n`);
    process.exitCode = 1;
  });
}
