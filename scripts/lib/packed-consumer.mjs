/** Install a verified manifold tarball outside the author's repository. */

import { execFile } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { archiveDigests, MANIFOLD, packArchive, verifyArchiveBundle } from './package-archive.mjs';

import { checkStandaloneGraph, describeGraph, readPnpmLock, selectedPackage } from './pnpm-lock.mjs';

export { MANIFOLD };

// Any undeclared fallback to the retired manifold registry must fail.
export const ISOLATED_NPMRC = '@maquinista-dev:registry=http://127.0.0.1:9/\n';
export const CONSUMER_CONFIG = 'pnpm-workspace.yaml';

/**
 * The manifest fields a resolution reads. `manifestOnly` keeps these and
 * nothing else: scripts, workspaces and tooling fields
 * cannot change what pnpm resolves for a single package, and dropping them
 * keeps a lock-only proof from depending on anything but the pins.
 */
export const RESOLUTION_FIELDS = [
  'name',
  'version',
  'private',
  'engines',
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'packageManager',
];

/** The manifest reduced to `RESOLUTION_FIELDS`, in that order. */
export function reduceManifest(manifest) {
  const out = {};
  for (const field of RESOLUTION_FIELDS) if (manifest[field] !== undefined) out[field] = manifest[field];
  return out;
}

/** Never copied from a consumer source: build output, installs, local state. */
const SKIPPED = new Set(['node_modules', 'dist', '.astro', 'pnpm-lock.yaml', '.npmrc', '.bin']);

/**
 * @typedef {object} PackedArtifact
 * @property {string} tarball  Absolute path of the `.tgz`.
 * @property {string} name     Package name inside it.
 * @property {string} version  Package version inside it.
 * @property {string} integrity  SHA-512 of the archive bytes in SRI form.
 */

/**
 * @typedef {object} ConsumerStep
 * @property {string} name                   Label for reports and `failed.name`.
 * @property {string[]} command              argv, run with `cwd` = the consumer copy.
 * @property {Record<string,string>} [env]   Extra environment for this step only.
 */

/**
 * @typedef {object} StepResult
 * @property {string} name
 * @property {boolean} ok
 * @property {number|null} code   Exit status (null when killed by a signal).
 * @property {number} ms          Wall time.
 * @property {string} output      Combined stdout and stderr.
 */

/**
 * @typedef {object} Resolution
 * @property {string} packageDir           Realpath of the installed manifold directory.
 * @property {string} version              Its manifest version.
 * @property {Record<string,string>} subpaths  Each probed subpath -> the file it resolved to.
 * @property {string} lockResolved         The lockfile's `resolved` for manifold (a `file:` tarball).
 */

/**
 * @typedef {object} PackedConsumerResult
 * @property {string} dir                  The consumer copy (under `workRoot`). The caller deletes `workRoot`.
 * @property {StepResult[]} steps          Every step that ran, in order: install, ls, then the caller's.
 * @property {StepResult} [failed]         The first failing step; later steps did not run.
 * @property {Resolution} [resolution]     Present when install and graph validation passed (never in `manifestOnly` mode).
 */

function run(command, args, { cwd, env }) {
  const started = Date.now();
  return new Promise((done) => {
    execFile(command, args, { cwd, env, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      const code = error ? (typeof error.code === 'number' ? error.code : null) : 0;
      done({ ok: code === 0, code, ms: Date.now() - started, output: `${stdout}${stderr}` });
    });
  });
}

/** Drop lifecycle state and config which could affect isolated resolution. */
export function consumerEnv(env, repoRoot) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || /^(npm_|pnpm_|node_path$|node_options$|init_cwd$)/i.test(key)) continue;
    out[key] = value;
  }
  const root = resolve(repoRoot);
  const pathKey = Object.keys(out).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  out[pathKey] = (out[pathKey] ?? '')
    .split(delimiter)
    .filter((entry) => isAbsolute(entry) && !isInside(resolve(entry), root))
    .join(delimiter);
  return out;
}

function isolatedEnv(env, repoRoot, dir, base, npmrcPath = join(dir, '.npmrc')) {
  const parent = dirname(dir);
  return {
    ...consumerEnv(env, repoRoot),
    ...baseEnv(base),
    PNPM_CONFIG_HOME: join(parent, '.pnpm-config'),
    PNPM_CONFIG_CACHE_DIR: join(parent, '.pnpm-cache'),
    PNPM_CONFIG_STATE_DIR: join(parent, '.pnpm-state'),
    PNPM_HOME: join(parent, '.pnpm-home'),
    PNPM_CONFIG_NPMRC_AUTH_FILE: npmrcPath,
    PNPM_CONFIG_STORE_DIR: join(parent, '.pnpm-store'),
  };
}

const isInside = (path, root) => path === root || path.startsWith(root + sep);

/**
 * @typedef {object} SiteBase
 * @property {string} variable  The environment variable the consumer reads its site prefix from
 *   (examples/project-site: `PROJECT_SITE_BASE`).
 * @property {string} value     The prefix, such as `/kestrel`; `/` is the domain root.
 */

/**
 * The environment that selects a consumer's site prefix.
 * A consumer names its own variable, so the runner learns no consumer's
 * convention; it only guarantees that every step of a run — install, build,
 * the consumer's own check, and every control step run later in the same copy
 * — sees the same prefix. A build and a check that disagree on the prefix
 * would each be self-consistent and prove nothing about the other. Without a
 * `base` the environment is unchanged, so callers that never pass one
 * (check:guide, check:consumer-pins) run exactly as before.
 *
 * @param {SiteBase} [base]
 * @returns {Record<string,string>}
 */
export function baseEnv(base) {
  if (base === undefined) return {};
  const { variable, value } = base;
  if (typeof variable !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable)) {
    throw new Error(`base.variable must be an environment variable name, got ${JSON.stringify(variable)}`);
  }
  if (typeof value !== 'string' || !value.startsWith('/')) {
    throw new Error(`base.value must be a site prefix that starts with "/", got ${JSON.stringify(value)}`);
  }
  return { [variable]: value };
}

/**
 * Refuse a directory from which Node could reach this repository's packages:
 * one inside it, or one with a `node_modules` in any ancestor (Node's module
 * lookup walks up every parent).
 */
export function assertOutsideRepository(dir, repoRoot) {
  const target = resolve(dir);
  const root = resolve(repoRoot);
  if (isInside(target, root) || isInside(root, target)) {
    throw new Error(`packed consumer at ${target} overlaps the repository ${root}; use a directory outside it`);
  }
  for (let at = dirname(target); ; at = dirname(at)) {
    if (existsSync(join(at, 'pnpm-workspace.yaml'))) {
      throw new Error(`packed consumer at ${target} has a pnpm workspace in its ancestor ${at}`);
    }
    if (existsSync(join(at, 'node_modules'))) {
      throw new Error(`packed consumer at ${target} has node_modules in its ancestor ${at}; Node would resolve from it`);
    }
    if (dirname(at) === at) break;
  }
}

/**
 * The consumer's manifest with its manifold dependency pointed at the tarball.
 *
 * The consumer must already pin manifold **exactly at the packed version** —
 * what it would pin against a registry. A different pin is refused rather than
 * rewritten, so a fixture cannot drift from the version it claims to prove.
 * manifold under `devDependencies` or `peerDependencies` is refused too: a
 * consumer depends on it at runtime.
 */
export function rewriteManifest(manifest, artifact) {
  const pinned = manifest.dependencies?.[artifact.name];
  if (pinned === undefined) {
    throw new Error(`consumer manifest does not declare ${artifact.name} in dependencies`);
  }
  if (pinned !== artifact.version) {
    throw new Error(
      `consumer pins ${artifact.name}@${pinned} but the packed artifact is ${artifact.version}; ` +
        'pin the exact version the consumer would install',
    );
  }
  for (const field of ['devDependencies', 'peerDependencies', 'optionalDependencies']) {
    if (manifest[field]?.[artifact.name] !== undefined) {
      throw new Error(`consumer declares ${artifact.name} in ${field}; it belongs in dependencies only`);
    }
  }
  if (manifest.workspaces !== undefined) {
    throw new Error('consumer manifest declares workspaces; a packed consumer is a single package');
  }
  return {
    ...manifest,
    dependencies: { ...manifest.dependencies, [artifact.name]: `file:${artifact.tarball}` },
  };
}

/** Read name and version out of a tarball's `package/package.json`. */
async function inspectTarball(tarball) {
  const { ok, output } = await run('tar', ['-xOzf', tarball, 'package/package.json'], { env: process.env });
  if (!ok) throw new Error(`cannot read package/package.json from ${tarball}:\n${output}`);
  const { name, version } = JSON.parse(output);
  return { tarball, name, version, ...archiveDigests(await readFile(tarball)) };
}

/** Reuse the verified bundle supplied by CI/check:all, or pack for a standalone proof. */
export async function packManifold({ repoRoot, destination, reuse = true }) {
  if (reuse && process.env.MANIFOLD_ARCHIVE_DIR) {
    return verifyArchiveBundle({ repoRoot, destination: resolve(repoRoot, process.env.MANIFOLD_ARCHIVE_DIR) });
  }
  return packArchive({ repoRoot, destination, env: consumerEnv(process.env, '/nonexistent') });
}

/**
 * A copy of `artifact` whose `package.json` has been passed through `edit`
 * (which mutates the parsed manifest in place). Used for negative controls —
 * remove an export and prove the consumer stops building. The repack is plain
 * `tar`, so no lifecycle script runs.
 */
export async function editPackedManifest(artifact, edit, destination) {
  const work = await mkdtemp(join(destination, 'repack-'));
  const extract = await run('tar', ['-xzf', artifact.tarball, '-C', work], { env: process.env });
  if (!extract.ok) throw new Error(`cannot extract ${artifact.tarball}:\n${extract.output}`);
  const manifestPath = join(work, 'package', 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  edit(manifest);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const tarball = join(destination, `edited-${basename(work)}-${basename(artifact.tarball)}`);
  const pack = await run('tar', ['-czf', tarball, '-C', work, 'package'], { env: process.env });
  if (!pack.ok) throw new Error(`cannot repack ${tarball}:\n${pack.output}`);
  await rm(work, { recursive: true, force: true });
  return inspectTarball(tarball);
}

function canonicalPath(targetPath) {
  try {
    return realpathSync(targetPath);
  } catch {
    return resolve(targetPath);
  }
}

/**
 * Validate a consumer manifest that already binds `@maquinista-dev/manifold`
 * directly to a `file:` archive locator (e.g. generated by `manifold init`).
 * Never rewrites the manifest.
 */
export function validateBoundManifest(manifest, artifact) {
  const pinned = manifest.dependencies?.[artifact.name];
  if (typeof pinned !== 'string' || !pinned.startsWith('file:')) {
    throw new Error(
      `bound-archive consumer manifest must declare ${artifact.name} as a file: archive locator, got ${JSON.stringify(pinned)}`,
    );
  }
  for (const field of ['devDependencies', 'peerDependencies', 'optionalDependencies']) {
    if (manifest[field]?.[artifact.name] !== undefined) {
      throw new Error(`consumer declares ${artifact.name} in ${field}; it belongs in dependencies only`);
    }
  }
  if (manifest.workspaces !== undefined) {
    throw new Error('consumer manifest declares workspaces; a packed consumer is a single package');
  }
  return pinned;
}

export function lockedArtifact(dir, artifact, lock, options = {}) {
  const expectedSpecifier = options.expectedSpecifier ?? `file:${artifact.tarball}`;
  const expectedTarballReal = canonicalPath(artifact.tarball);
  if (typeof expectedSpecifier !== 'string' || !expectedSpecifier.startsWith('file:')) {
    throw new Error(`expected a file: specifier for ${artifact.name}, got ${JSON.stringify(expectedSpecifier)}`);
  }
  if (canonicalPath(resolve(dir, expectedSpecifier.slice(5))) !== expectedTarballReal) {
    throw new Error(
      `manifest specifier ${JSON.stringify(expectedSpecifier)} resolves outside the verified archive ${expectedTarballReal}`,
    );
  }
  const direct = lock.importers['.']?.dependencies?.[artifact.name];
  const locked = direct && selectedPackage(artifact.name, direct.version, lock)?.info;
  const tarball = locked?.resolution?.tarball;
  if (
    direct?.specifier !== expectedSpecifier ||
    !tarball?.startsWith('file:') ||
    canonicalPath(resolve(dir, tarball.slice(5))) !== expectedTarballReal ||
    locked?.version !== artifact.version
  ) {
    throw new Error('lockfile does not identify the verified manifold tarball and version');
  }
  if (locked.resolution.integrity !== artifact.integrity) {
    throw new Error('lockfile integrity differs from the archive SHA-512');
  }
  return tarball;
}

/** Resolve the installed entrypoints and peers through Node using both parent origins. */
export async function resolution(dir, artifact, subpaths, env, lockResolved) {
  const modules = join(await realpath(dir), 'node_modules');
  const packageDir = await realpath(join(modules, ...artifact.name.split('/')));
  if (!isInside(packageDir, modules) || packageDir === modules) {
    throw new Error(`manifold resolved to ${packageDir}, outside the consumer's node_modules`);
  }
  const { name, version, peerDependencies, dependencies } = JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf8'));
  if (name !== artifact.name || version !== artifact.version) throw new Error(`installed ${name}@${version}, packed ${artifact.name}@${artifact.version}`);

  const roots = [pathToFileURL(join(dir, 'package.json')).href, pathToFileURL(join(packageDir, 'package.json')).href];
  const exports = subpaths.map((s) => `${artifact.name}/${s}`);
  const peers = Object.keys(peerDependencies);
  const runtime = Object.keys(dependencies);
  const script = `
    const [consumer, manifold] = ${JSON.stringify(roots)};
    const resolve = (names, from) => Object.fromEntries(names.map((name) => [name, import.meta.resolve(name, from)]));
    console.log(JSON.stringify({
      exports: resolve(${JSON.stringify(exports)}, consumer),
      consumerPeers: resolve(${JSON.stringify(peers)}, consumer),
      manifoldPeers: resolve(${JSON.stringify(peers)}, manifold),
      runtime: resolve(${JSON.stringify(runtime)}, manifold),
    }));
  `;
  const result = await run(process.execPath, ['--experimental-import-meta-resolve', '--input-type=module', '-e', script], { cwd: dir, env });
  if (!result.ok) throw new Error(`cannot resolve manifold's exports or dependencies from the consumer:\n${result.output}`);
  const selected = JSON.parse(result.output);
  const resolved = {};
  for (const [specifier, url] of Object.entries(selected.exports)) {
    const file = await realpath(new URL(url));
    if (!isInside(file, packageDir)) throw new Error(`${specifier} resolved to ${file}, outside the installed artifact`);
    await runImport(specifier);
    resolved[specifier] = relative(packageDir, file).split(sep).join('/');
  }
  for (const [peer, url] of Object.entries(selected.consumerPeers)) {
    const file = await realpath(new URL(url));
    if (!isInside(file, modules) || file !== await realpath(new URL(selected.manifoldPeers[peer]))) {
      throw new Error(`${peer} does not share one physical instance between manifold and its consumer`);
    }
  }
  for (const [dep, url] of Object.entries(selected.runtime)) {
    const file = await realpath(new URL(url));
    if (!isInside(file, modules)) throw new Error(`${dep} resolves outside the consumer's node_modules`);
  }
  return { packageDir, version, subpaths: resolved, lockResolved };

  async function runImport(specifier) {
    const check = await run(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(specifier)})`], { cwd: dir, env });
    if (!check.ok) throw new Error(`cannot import ${specifier}:\n${check.output}`);
  }
}

/**
 * Copy a consumer outside the repository, install it against the tarball, and
 * run its steps. Never throws for a failing step — it stops and reports
 * `failed`, so a negative control can assert *which* step failed and why. It
 * does throw for a misuse (a source with a wrong manifold pin, a work root
 * inside the repository).
 *
 * @param {object} options
 * @param {string} options.source        Directory of consumer files to copy (a fixture, or files a manual materialized).
 * @param {PackedArtifact} options.artifact  From `packManifold` or `editPackedManifest`.
 * @param {string} options.repoRoot      This repository; the copy must be unreachable from it.
 * @param {string} options.workRoot      Parent for the copy, outside the repository. The caller removes it.
 * @param {string} [options.name]        Directory name for the copy (default `consumer`).
 * @param {ConsumerStep[]} [options.steps]  Run after install and the graph check, in order.
 * @param {(dir: string) => (void|Promise<void>)} [options.mutate]  Edit the copy before install (negative controls).
 * @param {string[]} [options.subpaths]  manifold subpaths to prove resolve from the artifact (default: all five).
 * @param {NodeJS.ProcessEnv} [options.env]  Base environment (default `process.env`), cleaned by `consumerEnv`.
 * @param {SiteBase} [options.base]      The site prefix every step builds and checks under (`baseEnv`); absent, the root.
 * @param {boolean} [options.manifestOnly]  Resolve the manifest lock-only, without installing.
 * @param {'rewrite-version'|'bound-archive'} [options.manifestMode]
 *   `'rewrite-version'` (default) copies `source` under `workRoot/name` and rewrites
 *   bare `"<version>"` to `file:<tarball>`. `'bound-archive'` runs **in place**
 *   inside `source` at its original relative depth (writing `pnpm-lock.yaml`,
 *   `node_modules`, and applying `mutate`) and never rewrites `package.json`,
 *   validating the intact relative or absolute `file:` locator; callers must
 *   pass a disposable directory outside the repository (`assertOutsideRepository`
 *   enforces the repository boundary).
 * @returns {Promise<PackedConsumerResult>}
 */
export async function runPackedConsumer(options) {
  const {
    source,
    artifact,
    repoRoot,
    workRoot,
    name = 'consumer',
    steps = [],
    mutate,
    subpaths = ['content', 'render', 'metadata', 'surfaces', 'verify'],
    env: callerEnv = process.env,
    base,
    manifestOnly = false,
    manifestMode = 'rewrite-version',
  } = options;
  if (manifestMode !== 'rewrite-version' && manifestMode !== 'bound-archive') {
    throw new Error(`unsupported manifestMode ${JSON.stringify(manifestMode)} (expected "rewrite-version" or "bound-archive")`);
  }
  if (!isAbsolute(workRoot)) throw new Error('workRoot must be an absolute path');
  const repoReal = await realpath(repoRoot);
  const workReal = await realpath(workRoot);

  let dir;
  let manifestPath;
  let npmrcPath;
  let originalManifestBytes = null;

  if (manifestMode === 'bound-archive') {
    dir = await realpath(source);
    assertOutsideRepository(dir, repoReal);
    manifestPath = join(dir, 'package.json');
    originalManifestBytes = await readFile(manifestPath);
    const parsed = JSON.parse(originalManifestBytes.toString('utf8'));
    validateBoundManifest(parsed, artifact);
    npmrcPath = join(workReal, `.${name.replace(/[^a-zA-Z0-9._-]+/g, '-')}-isolated.npmrc`);
    await writeFile(npmrcPath, ISOLATED_NPMRC);
    if (mutate) await mutate(dir);
  } else {
    dir = join(workReal, name);
    assertOutsideRepository(dir, repoReal);
    if (existsSync(dir)) throw new Error(`${dir} already exists`);

    manifestPath = join(dir, 'package.json');
    let manifest;
    if (manifestOnly) {
      await mkdir(dir, { recursive: true });
      manifest = reduceManifest(JSON.parse(await readFile(join(source, 'package.json'), 'utf8')));
    } else {
      await cp(source, dir, {
        recursive: true,
        filter: async (path) => {
          if (SKIPPED.has(basename(path)) && resolve(path) !== resolve(source)) return false;
          if ((await lstat(path)).isSymbolicLink()) throw new Error(`consumer source contains a symlink: ${path}`);
          return true;
        },
      });
      manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    }
    const rewritten = rewriteManifest(manifest, artifact);
    await writeFile(manifestPath, `${JSON.stringify(rewritten, null, 2)}\n`);
    if (manifestOnly) await cp(join(source, CONSUMER_CONFIG), join(dir, CONSUMER_CONFIG));
    npmrcPath = join(dir, '.npmrc');
    await writeFile(npmrcPath, ISOLATED_NPMRC);
    if (mutate) await mutate(dir);
  }

  const env = isolatedEnv(callerEnv, repoRoot, dir, base, npmrcPath);
  const install = {
    name: 'install',
    ...await run('pnpm', ['install', '--no-frozen-lockfile', ...(manifestOnly ? ['--lockfile-only'] : [])], { cwd: dir, env }),
  };
  const results = [install];
  if (!install.ok) return { dir, steps: results, failed: install };

  let resolved;
  let graph;
  let stage = 'validate lock graph';
  let started = Date.now();
  try {
    const lock = await readPnpmLock(dir);
    const actualBytes = await readFile(manifestPath);
    if (manifestMode === 'bound-archive' && !mutate && !actualBytes.equals(originalManifestBytes)) {
      throw new Error('bound-archive mode unexpectedly modified consumer package.json bytes');
    }
    const actual = JSON.parse(actualBytes.toString('utf8'));
    graph = checkStandaloneGraph(lock, actual);
    if (!graph.ok) throw new Error(describeGraph(graph).join('\n'));
    if (manifestOnly && existsSync(join(dir, 'node_modules'))) throw new Error('lock-only install wrote node_modules');
    results.push({ name: stage, ok: true, code: 0, ms: Date.now() - started, output: '' });

    stage = 'resolve from artifact';
    started = Date.now();
    const expectedSpecifier =
      manifestMode === 'bound-archive' ? actual.dependencies?.[artifact.name] : `file:${artifact.tarball}`;
    const tarball = lockedArtifact(dir, artifact, lock, { expectedSpecifier });
    if (!manifestOnly) resolved = await resolution(dir, artifact, subpaths, env, tarball);
    results.push({ name: stage, ok: true, code: 0, ms: Date.now() - started, output: '' });
  } catch (error) {
    const failed = { name: stage, ok: false, code: null, ms: Date.now() - started, output: String(error?.message ?? error) };
    return { dir, steps: [...results, failed], failed, graph };
  }

  const following = await runConsumerSteps(dir, steps, { repoRoot, env: callerEnv, base, npmrcPath });
  return { dir, steps: [...results, ...following.steps], failed: following.failed, resolution: resolved, graph };
}

/**
 * Run more steps in a consumer copy `runPackedConsumer` already installed —
 * for a control that edits a file and rebuilds without paying for another
 * install. Same reporting: stops at, and returns, the first failure.
 *
 * @param {string} dir
 * @param {ConsumerStep[]} steps
 * A copy that `runPackedConsumer` ran under a `base` must be given the same
 * `base` here, or a control rebuilds it at the root.
 *
 * @param {{ repoRoot: string, env?: NodeJS.ProcessEnv, base?: SiteBase }} context
 * @returns {Promise<{ steps: StepResult[], failed?: StepResult }>}
 */
export async function runConsumerSteps(dir, steps, { repoRoot, env: callerEnv = process.env, base, npmrcPath }) {
  assertOutsideRepository(dir, repoRoot);
  const env = isolatedEnv(callerEnv, repoRoot, dir, base, npmrcPath);
  const results = [];
  for (const step of steps) {
    const outcome = await run(step.command[0], step.command.slice(1), { cwd: dir, env: { ...env, ...step.env } });
    const result = { name: step.name, ...outcome };
    results.push(result);
    if (!result.ok) return { steps: results, failed: result };
  }
  return { steps: results };
}

/** A fresh work root under the system temp directory. */
export const makeWorkRoot = (prefix = 'manifold-packed-') => mkdtemp(join(tmpdir(), prefix));
