/**
 * Verified, lock-artifact-bound, rollback-safe consumer pin upgrader
 * (`manifold upgrade <archive.tgz>`).
 *
 * Verifies archive SHA-256 / SHA-512 digests against explicit flags and/or
 * adjacent release sidecars (`SHA256SUMS`, `SHA512SUMS`, `archive.json`) BEFORE
 * touching any consumer file, reads `package.json` and `consumer-pins.json`
 * directly from the verified in-memory bytes, binds `@maquinista-dev/manifold`
 * exclusively to the verified `file:` archive locator, resolves with
 * `pnpm install --lockfile-only`, validates `checkStandaloneGraph` and exact
 * `verifyLockedArtifact` path + SHA-512 binding, and rolls back `package.json`
 * and `pnpm-lock.yaml` (including removing a previously absent lockfile) on
 * any failure.
 */
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import semver from 'semver';
import { parse as parseYaml } from 'yaml';
import {
  computeArchiveLocator,
  validateArchivePackageMetadata,
  type ArchivePackageMetadata,
} from './init.js';
import {
  LOCKFILE,
  checkStandaloneGraph,
  describeGraph,
  readPnpmLock,
  verifyLockedArtifact,
} from './pnpm-lock.js';

const execFileAsync = promisify(execFile);
const MANIFOLD_NAME = '@maquinista-dev/manifold';
const SHA256_HEX = /^[0-9a-f]{64}$/i;
const SHA512_HEX = /^[0-9a-f]{128}$/i;
const SHA512_SRI = /^sha512-[A-Za-z0-9+/]+=*$/;

export type ArchiveDigests = {
  readonly size: number;
  readonly sha256: string;
  readonly sha512Hex: string;
  readonly integrity: string;
};

export type VerifiedCandidateArchive = {
  readonly archivePath: string;
  readonly digests: ArchiveDigests;
  readonly digestSources: readonly string[];
  readonly metadata: ArchivePackageMetadata;
};

export type UpgradeChange = {
  readonly field: string;
  readonly name: string;
  readonly from: string | undefined;
  readonly to: string;
  readonly reason: string;
};

export type UpgradeSiteOptions = {
  readonly root: string;
  readonly archive: string;
  readonly cwd?: string;
  readonly sha256?: string;
  readonly integrity?: string;
  readonly absoluteArchive?: boolean;
  readonly dryRun?: boolean;
  readonly noResolve?: boolean;
  readonly keepOnError?: boolean;
  readonly env?: NodeJS.ProcessEnv;
  /** Internal test hook for injecting a custom lockfile resolver step. */
  readonly runResolve?: (dir: string, env: NodeJS.ProcessEnv) => Promise<void>;
};

export type UpgradeSiteResult = {
  readonly root: string;
  readonly archive: string;
  readonly manifoldVersion: string;
  readonly manifoldLocator: string;
  readonly integrity: string;
  readonly sha256: string;
  readonly digestSources: readonly string[];
  readonly changes: readonly UpgradeChange[];
  readonly dryRun: boolean;
  readonly resolved: boolean;
  readonly lockTarball?: string;
};

export function computeArchiveDigests(bytes: Buffer): ArchiveDigests {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const sha512 = createHash('sha512').update(bytes);
  const sha512Buf = sha512.digest();
  return {
    size: bytes.length,
    sha256,
    sha512Hex: sha512Buf.toString('hex'),
    integrity: `sha512-${sha512Buf.toString('base64')}`,
  };
}

function parseChecksumFile(content: string, filename: string, hexPattern: RegExp, label: string): string | undefined {
  let found: string | undefined;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '') continue;
    const match = /^([0-9a-fA-F]+)\s+\*?(.+)$/.exec(line);
    if (!match) {
      throw new Error(`${label} contains a malformed checksum line: ${JSON.stringify(rawLine)}`);
    }
    const [, digest, target] = match;
    if (!hexPattern.test(digest!)) {
      throw new Error(`${label} contains an invalid digest for ${target}`);
    }
    if (target === filename || target === `./${filename}`) {
      if (found !== undefined && found.toLowerCase() !== digest!.toLowerCase()) {
        throw new Error(`${label} contains conflicting digests for ${filename}`);
      }
      found = digest!.toLowerCase();
    }
  }
  return found;
}

function readTarMemberFromBuffer(bytes: Buffer, member: string, archivePath: string): string {
  try {
    return execFileSync('tar', ['-xOzf', '-', member], {
      input: bytes,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (error) {
    const stderr = (error as { stderr?: string | Buffer })?.stderr?.toString().trim();
    throw new Error(`cannot read ${member} from archive ${archivePath}${stderr ? `: ${stderr}` : ''}`);
  }
}

/**
 * Read a candidate archive once into memory, verify its SHA-256 / SHA-512
 * digests against explicit flags and/or adjacent sidecar files, and verify
 * internal `package.json` / `consumer-pins.json` consistency from the verified
 * in-memory bytes.
 */
export async function verifyCandidateArchive(options: {
  readonly archive: string;
  readonly cwd?: string;
  readonly sha256?: string;
  readonly integrity?: string;
}): Promise<VerifiedCandidateArchive> {
  if (!options.archive || typeof options.archive !== 'string' || options.archive.trim() === '') {
    throw new Error('manifold upgrade requires a path to a verified .tgz candidate archive');
  }
  const cwd = options.cwd ? resolve(options.cwd) : process.cwd();
  const resolvedInput = resolve(cwd, options.archive);
  if (!existsSync(resolvedInput)) {
    throw new Error(`candidate archive does not exist: ${resolvedInput}`);
  }
  const stat = lstatSync(resolvedInput);
  if (!stat.isFile()) {
    throw new Error(`candidate archive is not a regular file: ${resolvedInput}`);
  }
  const archivePath = realpathSync(resolvedInput);
  const bytes = await readFile(archivePath);
  const digests = computeArchiveDigests(bytes);
  const filename = basename(archivePath);
  const dir = dirname(archivePath);

  const digestSources: string[] = [];

  // 1. Explicit CLI/API digest flags.
  if (options.sha256 !== undefined) {
    if (!SHA256_HEX.test(options.sha256)) {
      throw new Error(`invalid --sha256 digest ${JSON.stringify(options.sha256)} (expected 64 hex characters)`);
    }
    if (options.sha256.toLowerCase() !== digests.sha256) {
      throw new Error(
        `candidate archive SHA-256 mismatch: expected ${options.sha256.toLowerCase()}, actual ${digests.sha256}`,
      );
    }
    digestSources.push('--sha256');
  }
  if (options.integrity !== undefined) {
    if (!SHA512_SRI.test(options.integrity)) {
      throw new Error(`invalid --integrity digest ${JSON.stringify(options.integrity)} (expected "sha512-<base64>")`);
    }
    if (options.integrity !== digests.integrity) {
      throw new Error(
        `candidate archive SHA-512 integrity mismatch: expected ${options.integrity}, actual ${digests.integrity}`,
      );
    }
    digestSources.push('--integrity');
  }

  // 2. Adjacent sidecars (SHA256SUMS, SHA512SUMS, archive.json).
  const sha256SumsPath = join(dir, 'SHA256SUMS');
  if (existsSync(sha256SumsPath)) {
    const expected = parseChecksumFile(await readFile(sha256SumsPath, 'utf8'), filename, SHA256_HEX, 'SHA256SUMS');
    if (expected !== undefined) {
      if (expected !== digests.sha256) {
        throw new Error(`SHA256SUMS disagrees with ${filename}: expected ${expected}, actual ${digests.sha256}`);
      }
      digestSources.push('SHA256SUMS');
    }
  }

  const sha512SumsPath = join(dir, 'SHA512SUMS');
  if (existsSync(sha512SumsPath)) {
    const expected = parseChecksumFile(await readFile(sha512SumsPath, 'utf8'), filename, SHA512_HEX, 'SHA512SUMS');
    if (expected !== undefined) {
      if (expected !== digests.sha512Hex) {
        throw new Error(`SHA512SUMS disagrees with ${filename}: expected ${expected}, actual ${digests.sha512Hex}`);
      }
      digestSources.push('SHA512SUMS');
    }
  }

  let archiveJsonMeta: { readonly name?: unknown; readonly version?: unknown; readonly size?: unknown; readonly sha256?: unknown; readonly integrity?: unknown } | undefined;
  const archiveJsonPath = join(dir, 'archive.json');
  if (existsSync(archiveJsonPath)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(archiveJsonPath, 'utf8'));
    } catch (error) {
      throw new Error(`adjacent archive.json is malformed JSON: ${(error as Error).message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('adjacent archive.json must be a JSON object');
    }
    archiveJsonMeta = parsed as Record<string, unknown>;
    let matchedAny = false;
    if (typeof archiveJsonMeta.sha256 === 'string') {
      if (!SHA256_HEX.test(archiveJsonMeta.sha256)) {
        throw new Error(`adjacent archive.json has invalid sha256 ${JSON.stringify(archiveJsonMeta.sha256)}`);
      }
      if (archiveJsonMeta.sha256.toLowerCase() !== digests.sha256) {
        throw new Error(
          `adjacent archive.json sha256 (${archiveJsonMeta.sha256.toLowerCase()}) disagrees with ${filename} (${digests.sha256})`,
        );
      }
      matchedAny = true;
    }
    if (typeof archiveJsonMeta.integrity === 'string') {
      if (!SHA512_SRI.test(archiveJsonMeta.integrity)) {
        throw new Error(`adjacent archive.json has invalid integrity ${JSON.stringify(archiveJsonMeta.integrity)}`);
      }
      if (archiveJsonMeta.integrity !== digests.integrity) {
        throw new Error(
          `adjacent archive.json integrity (${archiveJsonMeta.integrity}) disagrees with ${filename} (${digests.integrity})`,
        );
      }
      matchedAny = true;
    }
    if (typeof archiveJsonMeta.size === 'number' && archiveJsonMeta.size !== digests.size) {
      throw new Error(`adjacent archive.json size (${archiveJsonMeta.size}) disagrees with ${filename} (${digests.size})`);
    }
    if (matchedAny) digestSources.push('archive.json');
  }

  if (digestSources.length === 0) {
    throw new Error(
      `refusing unverified candidate archive ${archivePath}: provide --sha256 / --integrity or place adjacent SHA256SUMS, SHA512SUMS, or archive.json sidecars alongside the archive`,
    );
  }

  // 3. Extract and validate internal package.json and consumer-pins.json from the verified bytes.
  let manifestRaw: unknown;
  let pinsRaw: unknown;
  try {
    manifestRaw = JSON.parse(readTarMemberFromBuffer(bytes, 'package/package.json', archivePath));
  } catch (error) {
    throw new Error(`invalid package/package.json in ${archivePath}: ${(error as Error).message}`);
  }
  try {
    pinsRaw = JSON.parse(readTarMemberFromBuffer(bytes, 'package/consumer-pins.json', archivePath));
  } catch (error) {
    throw new Error(`invalid package/consumer-pins.json in ${archivePath}: ${(error as Error).message}`);
  }
  const metadata = validateArchivePackageMetadata(manifestRaw, pinsRaw, archivePath);
  if (metadata.manifest.private !== true) {
    throw new Error(`${archivePath}: archived package.json must declare "private": true`);
  }
  if (archiveJsonMeta) {
    if (archiveJsonMeta.name !== undefined && archiveJsonMeta.name !== metadata.manifest.name) {
      throw new Error(
        `adjacent archive.json name (${JSON.stringify(archiveJsonMeta.name)}) disagrees with archive manifest (${metadata.manifest.name})`,
      );
    }
    if (archiveJsonMeta.version !== undefined && archiveJsonMeta.version !== metadata.manifest.version) {
      throw new Error(
        `adjacent archive.json version (${JSON.stringify(archiveJsonMeta.version)}) disagrees with archive manifest (${metadata.manifest.version})`,
      );
    }
  }

  return { archivePath, digests, digestSources, metadata };
}

function isStricterNodeRange(candidateRange: string, currentRange: string): boolean {
  const candMin = semver.minVersion(candidateRange);
  const currMin = semver.minVersion(currentRange);
  if (!candMin || !currMin) return false;
  return semver.gt(candMin.version, currMin.version);
}

type ConsumerManifest = {
  name?: string;
  version?: string;
  private?: boolean;
  packageManager?: string;
  engines?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  [key: string]: unknown;
};

function computeUpdatedManifest(
  original: ConsumerManifest,
  candidate: VerifiedCandidateArchive,
  locator: string,
): { readonly updated: ConsumerManifest; readonly changes: readonly UpgradeChange[] } {
  if (!original.dependencies || typeof original.dependencies[MANIFOLD_NAME] !== 'string') {
    throw new Error(`consumer package.json does not declare ${MANIFOLD_NAME} in dependencies`);
  }
  for (const field of ['devDependencies', 'peerDependencies', 'optionalDependencies'] as const) {
    if (original[field]?.[MANIFOLD_NAME] !== undefined) {
      throw new Error(`consumer package.json declares ${MANIFOLD_NAME} in ${field}; it belongs in dependencies only`);
    }
  }

  const updated: ConsumerManifest = structuredClone(original);
  const changes: UpgradeChange[] = [];
  const { manifest, pins } = candidate.metadata;

  // 1. Bind @maquinista-dev/manifold directly to the verified archive locator.
  const prevManifold = updated.dependencies![MANIFOLD_NAME];
  if (prevManifold !== locator) {
    updated.dependencies![MANIFOLD_NAME] = locator;
    changes.push({
      field: 'dependencies',
      name: MANIFOLD_NAME,
      from: prevManifold,
      to: locator,
      reason: `bind verified ${MANIFOLD_NAME}@${manifest.version} archive`,
    });
  }

  // 2. Update all exact peers from consumer-pins.json in their existing dependency section(s).
  //    Add missing peers to `dependencies`, and drop lower-precedence duplicates so pnpm and
  //    `checkStandaloneGraph` never observe conflicting specifiers for the same peer.
  const depFields = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
  for (const [peer, exactVersion] of Object.entries(pins.peers)) {
    const presentIn = depFields.filter((field) => typeof updated[field]?.[peer] === 'string');
    if (presentIn.length === 0) {
      updated.dependencies![peer] = exactVersion;
      changes.push({
        field: 'dependencies',
        name: peer,
        from: undefined,
        to: exactVersion,
        reason: `exact peer required by ${MANIFOLD_NAME}@${manifest.version}`,
      });
      continue;
    }
    const primary = presentIn[0]!;
    const prev = updated[primary]![peer];
    if (prev !== exactVersion) {
      updated[primary]![peer] = exactVersion;
      changes.push({
        field: primary,
        name: peer,
        from: prev,
        to: exactVersion,
        reason: `exact peer required by ${MANIFOLD_NAME}@${manifest.version}`,
      });
    }
    for (const duplicate of presentIn.slice(1)) {
      const dupPrev = updated[duplicate]![peer];
      delete updated[duplicate]![peer];
      changes.push({
        field: duplicate,
        name: peer,
        from: dupPrev,
        to: '(removed duplicate)',
        reason: `remove duplicate peer pin superseded by ${primary}.${peer}@${exactVersion}`,
      });
    }
  }

  // 3. Update any already-declared obligation package whose pin fails its new constraint.
  for (const obligation of pins.obligations ?? []) {
    const depFields = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
    for (const field of depFields) {
      const section = updated[field];
      if (!section || typeof section[obligation.package] !== 'string') continue;
      const current = section[obligation.package]!;
      const validCurrent = semver.valid(current);
      if (validCurrent && semver.satisfies(validCurrent, obligation.constraint)) continue;
      const provenPin = pins.proven[obligation.package];
      if (provenPin && semver.valid(provenPin) && semver.satisfies(provenPin, obligation.constraint)) {
        section[obligation.package] = provenPin;
        changes.push({
          field,
          name: obligation.package,
          from: current,
          to: provenPin,
          reason: `satisfies obligation ${obligation.constraint} declared by ${obligation.declaredBy}`,
        });
      } else {
        throw new Error(
          `consumer pins ${obligation.package}@${current} in ${field}, which does not satisfy obligation ${obligation.constraint} ` +
            `(declared by ${obligation.declaredBy}) and consumer-pins.json provides no satisfying proven pin`,
        );
      }
    }
  }

  // 4. Update packageManager if declared.
  if (typeof updated.packageManager === 'string' && updated.packageManager !== pins.resolver) {
    const prev = updated.packageManager;
    updated.packageManager = pins.resolver;
    changes.push({
      field: 'packageManager',
      name: 'packageManager',
      from: prev,
      to: pins.resolver,
      reason: `align resolver with ${MANIFOLD_NAME}@${manifest.version}`,
    });
  }

  // 5. Update engines.node if declared and candidate floor is stricter.
  const candidateNode = manifest.engines?.node;
  if (
    candidateNode &&
    typeof updated.engines?.node === 'string' &&
    isStricterNodeRange(candidateNode, updated.engines.node)
  ) {
    const prev = updated.engines.node;
    updated.engines.node = candidateNode;
    changes.push({
      field: 'engines',
      name: 'node',
      from: prev,
      to: candidateNode,
      reason: `stricter Node floor required by ${MANIFOLD_NAME}@${manifest.version}`,
    });
  }

  return { updated, changes };
}

function canonicalDir(dir: string): string {
  const abs = resolve(dir);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

function unquoteIniValue(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function findAncestorWorkspaceManifest(startDir: string): string | undefined {
  let current = dirname(startDir);
  while (true) {
    for (const filename of ['pnpm-workspace.yaml', 'pnpm-workspace.yml']) {
      const candidate = join(current, filename);
      if (existsSync(candidate)) return candidate;
    }
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

function hasNonEmptyPattern(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() !== '';
  if (Array.isArray(value)) return value.some((item) => typeof item === 'string' && item.trim() !== '');
  return false;
}

function isTruthyFlag(value: unknown): boolean {
  return value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true');
}

/**
 * Verify that `pnpm install --lockfile-only` in `root` will write only
 * `<root>/pnpm-lock.yaml` rather than mutating a shared workspace lockfile or
 * an external `lockfile-dir`. Called before writing any consumer file so
 * unsupported layouts fail cleanly with zero mutations.
 */
function assertStandaloneLockfileLayout(root: string, env: NodeJS.ProcessEnv): void {
  const rootAbs = resolve(root);
  const rootReal = canonicalDir(rootAbs);

  const localYml = join(rootAbs, 'pnpm-workspace.yml');
  if (existsSync(localYml)) {
    throw new Error(
      `refusing to upgrade ${root}: found ${localYml}; pnpm requires "pnpm-workspace.yaml" and manifold upgrade only supports standalone consumers with a local ${LOCKFILE}`,
    );
  }

  const localWorkspacePath = join(rootAbs, 'pnpm-workspace.yaml');
  if (existsSync(localWorkspacePath)) {
    let parsed: unknown;
    try {
      parsed = parseYaml(readFileSync(localWorkspacePath, 'utf8'));
    } catch (error) {
      throw new Error(
        `refusing to upgrade ${root}: ${localWorkspacePath} is not valid YAML (${(error as Error).message})`,
      );
    }
    if (parsed !== null && parsed !== undefined) {
      if (typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`refusing to upgrade ${root}: ${localWorkspacePath} must be a YAML mapping`);
      }
      const ws = parsed as Record<string, unknown>;
      if (Object.prototype.hasOwnProperty.call(ws, 'packages') && ws.packages !== undefined && ws.packages !== null) {
        throw new Error(
          `refusing to upgrade ${root}: ${localWorkspacePath} declares workspace packages; manifold upgrade only supports standalone consumers with a local ${LOCKFILE}`,
        );
      }
      for (const key of ['lockfileDir', 'lockfile-dir'] as const) {
        const value = ws[key];
        if (typeof value === 'string' && value.trim() !== '') {
          const target = canonicalDir(resolve(rootReal, value.trim()));
          if (target !== rootReal) {
            throw new Error(
              `refusing to upgrade ${root}: ${localWorkspacePath} sets ${key} to ${JSON.stringify(value)} outside ${root}`,
            );
          }
        }
      }
      for (const key of ['lockfile', 'useLockfile', 'use-lockfile'] as const) {
        const value = ws[key];
        if (value === false || (typeof value === 'string' && value.trim().toLowerCase() === 'false')) {
          throw new Error(
            `refusing to upgrade ${root}: ${localWorkspacePath} disables ${LOCKFILE} (${key}: false)`,
          );
        }
      }
      for (const key of ['gitBranchLockfile', 'git-branch-lockfile'] as const) {
        if (isTruthyFlag(ws[key])) {
          throw new Error(
            `refusing to upgrade ${root}: ${localWorkspacePath} enables branch lockfiles (${key}: true); manifold upgrade only supports standalone consumers with a single ${LOCKFILE}`,
          );
        }
      }
      for (const key of ['mergeGitBranchLockfiles', 'merge-git-branch-lockfiles'] as const) {
        if (isTruthyFlag(ws[key])) {
          throw new Error(
            `refusing to upgrade ${root}: ${localWorkspacePath} enables branch-lockfile merging (${key}: true); manifold upgrade only supports standalone consumers with a single ${LOCKFILE}`,
          );
        }
      }
      for (const key of [
        'mergeGitBranchLockfilesBranchPattern',
        'merge-git-branch-lockfiles-branch-pattern',
      ] as const) {
        if (hasNonEmptyPattern(ws[key])) {
          throw new Error(
            `refusing to upgrade ${root}: ${localWorkspacePath} enables branch-lockfile merging (${key}); manifold upgrade only supports standalone consumers with a single ${LOCKFILE}`,
          );
        }
      }
    }
  } else {
    const ancestor =
      findAncestorWorkspaceManifest(rootAbs) ??
      (rootReal !== rootAbs ? findAncestorWorkspaceManifest(rootReal) : undefined);
    if (ancestor !== undefined) {
      throw new Error(
        `refusing to upgrade ${root}: found ancestor pnpm workspace manifest at ${ancestor}; ` +
          `manifold upgrade only supports standalone consumers with a local ${LOCKFILE} ` +
          '(run outside a pnpm workspace or isolate this directory with its own pnpm-workspace.yaml without packages)',
      );
    }
  }

  const npmrcPath = join(rootAbs, '.npmrc');
  if (existsSync(npmrcPath)) {
    const lines = readFileSync(npmrcPath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (line === '' || line.startsWith('#') || line.startsWith(';')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim().toLowerCase();
      const value = unquoteIniValue(line.slice(eq + 1));
      if (key === 'lockfile-dir' || key === 'lockfile_dir') {
        if (value !== '' && canonicalDir(resolve(rootReal, value)) !== rootReal) {
          throw new Error(
            `refusing to upgrade ${root}: ${npmrcPath} redirects ${key} to ${JSON.stringify(value)} outside ${root}`,
          );
        }
      } else if (
        (key === 'lockfile' || key === 'use-lockfile' || key === 'use_lockfile') &&
        value.toLowerCase() === 'false'
      ) {
        throw new Error(`refusing to upgrade ${root}: ${npmrcPath} disables ${LOCKFILE} (${key}=false)`);
      } else if (
        (key === 'git-branch-lockfile' || key === 'git_branch_lockfile') &&
        value.toLowerCase() === 'true'
      ) {
        throw new Error(
          `refusing to upgrade ${root}: ${npmrcPath} enables branch lockfiles (${key}=true); manifold upgrade only supports standalone consumers with a single ${LOCKFILE}`,
        );
      } else if (
        (key === 'merge-git-branch-lockfiles' || key === 'merge_git_branch_lockfiles') &&
        value.toLowerCase() === 'true'
      ) {
        throw new Error(
          `refusing to upgrade ${root}: ${npmrcPath} enables branch-lockfile merging (${key}=true); manifold upgrade only supports standalone consumers with a single ${LOCKFILE}`,
        );
      } else if (
        (key === 'merge-git-branch-lockfiles-branch-pattern' ||
          key === 'merge_git_branch_lockfiles_branch_pattern' ||
          key.startsWith('merge-git-branch-lockfiles-branch-pattern[')) &&
        value !== ''
      ) {
        throw new Error(
          `refusing to upgrade ${root}: ${npmrcPath} enables branch-lockfile merging (${key}); manifold upgrade only supports standalone consumers with a single ${LOCKFILE}`,
        );
      }
    }
  }

  for (const [rawKey, rawValue] of Object.entries(env)) {
    if (typeof rawValue !== 'string') continue;
    const key = rawKey.toLowerCase();
    const value = rawValue.trim();
    if (
      key === 'npm_config_lockfile_dir' ||
      key === 'pnpm_lockfile_dir' ||
      key === 'pnpm_config_lockfile_dir'
    ) {
      if (value !== '' && canonicalDir(resolve(rootReal, value)) !== rootReal) {
        throw new Error(
          `refusing to upgrade ${root}: environment variable ${rawKey} redirects lockfile outside ${root}`,
        );
      }
    } else if (
      (key === 'npm_config_lockfile' ||
        key === 'npm_config_use_lockfile' ||
        key === 'pnpm_lockfile' ||
        key === 'pnpm_use_lockfile' ||
        key === 'pnpm_config_lockfile' ||
        key === 'pnpm_config_use_lockfile') &&
      value.toLowerCase() === 'false'
    ) {
      throw new Error(`refusing to upgrade ${root}: environment variable ${rawKey} disables ${LOCKFILE}`);
    } else if (
      (key === 'npm_config_git_branch_lockfile' ||
        key === 'pnpm_git_branch_lockfile' ||
        key === 'pnpm_config_git_branch_lockfile') &&
      value.toLowerCase() === 'true'
    ) {
      throw new Error(
        `refusing to upgrade ${root}: environment variable ${rawKey} enables branch lockfiles; manifold upgrade only supports standalone consumers with a single ${LOCKFILE}`,
      );
    } else if (
      (key === 'npm_config_merge_git_branch_lockfiles' ||
        key === 'pnpm_merge_git_branch_lockfiles' ||
        key === 'pnpm_config_merge_git_branch_lockfiles') &&
      value.toLowerCase() === 'true'
    ) {
      throw new Error(
        `refusing to upgrade ${root}: environment variable ${rawKey} enables branch-lockfile merging; manifold upgrade only supports standalone consumers with a single ${LOCKFILE}`,
      );
    } else if (
      (key === 'npm_config_merge_git_branch_lockfiles_branch_pattern' ||
        key === 'pnpm_merge_git_branch_lockfiles_branch_pattern' ||
        key === 'pnpm_config_merge_git_branch_lockfiles_branch_pattern') &&
      value !== ''
    ) {
      throw new Error(
        `refusing to upgrade ${root}: environment variable ${rawKey} enables branch-lockfile merging; manifold upgrade only supports standalone consumers with a single ${LOCKFILE}`,
      );
    }
  }

  const lockfilePath = join(rootAbs, LOCKFILE);
  if (existsSync(lockfilePath) && lstatSync(lockfilePath).isSymbolicLink()) {
    const lockReal = canonicalDir(dirname(realpathSync(lockfilePath)));
    if (lockReal !== rootReal) {
      throw new Error(
        `refusing to upgrade ${root}: ${lockfilePath} is a symlink resolving outside ${root}`,
      );
    }
  }
}

function parseRequiredPnpmVersion(resolver: string): string {
  const match = /^pnpm@([^\s+]+)(?:\+.*)?$/.exec(resolver.trim());
  if (!match) {
    throw new Error(
      `candidate consumer-pins.json declares unsupported resolver ${JSON.stringify(resolver)} (expected pnpm@<version>)`,
    );
  }
  return match[1]!;
}

async function readActivePnpmVersion(dir: string, env: NodeJS.ProcessEnv): Promise<string> {
  try {
    const { stdout } = await execFileAsync('pnpm', ['--version'], {
      cwd: dir,
      env,
      maxBuffer: 1024 * 1024,
    });
    const lines = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== '');
    const version = lines.at(-1);
    if (!version) {
      throw new Error('pnpm --version produced empty output');
    }
    return version;
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    const detail = `${err.stdout ?? ''}${err.stderr ?? ''}`.trim() || err.message || String(error);
    throw new Error(`failed to determine active pnpm version:\n${detail}`);
  }
}

async function assertEffectivePnpmConfig(dir: string, env: NodeJS.ProcessEnv): Promise<void> {
  const rootReal = canonicalDir(dir);
  let rawJson: string;
  try {
    const { stdout } = await execFileAsync('pnpm', ['config', 'list', '--json'], {
      cwd: dir,
      env,
      maxBuffer: 4 * 1024 * 1024,
    });
    rawJson = stdout.trim();
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    const detail = `${err.stdout ?? ''}${err.stderr ?? ''}`.trim() || err.message || String(error);
    throw new Error(`failed to inspect effective pnpm configuration:\n${detail}`);
  }

  let cfg: unknown;
  try {
    cfg = JSON.parse(rawJson);
  } catch (error) {
    throw new Error(`pnpm config list --json returned malformed JSON: ${(error as Error).message}`);
  }
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return;
  const record = cfg as Record<string, unknown>;

  for (const key of ['gitBranchLockfile', 'git-branch-lockfile'] as const) {
    if (isTruthyFlag(record[key])) {
      throw new Error(
        `refusing to upgrade ${dir}: effective pnpm configuration enables branch lockfiles (${key}: true); manifold upgrade only supports standalone consumers with a single ${LOCKFILE}`,
      );
    }
  }
  for (const key of ['mergeGitBranchLockfiles', 'merge-git-branch-lockfiles'] as const) {
    if (isTruthyFlag(record[key])) {
      throw new Error(
        `refusing to upgrade ${dir}: effective pnpm configuration enables branch-lockfile merging (${key}: true); manifold upgrade only supports standalone consumers with a single ${LOCKFILE}`,
      );
    }
  }
  for (const key of [
    'mergeGitBranchLockfilesBranchPattern',
    'merge-git-branch-lockfiles-branch-pattern',
  ] as const) {
    if (hasNonEmptyPattern(record[key])) {
      throw new Error(
        `refusing to upgrade ${dir}: effective pnpm configuration enables branch-lockfile merging (${key}); manifold upgrade only supports standalone consumers with a single ${LOCKFILE}`,
      );
    }
  }
  for (const key of ['lockfileDir', 'lockfile-dir'] as const) {
    const value = record[key];
    if (typeof value === 'string' && value.trim() !== '') {
      const target = canonicalDir(resolve(rootReal, value.trim()));
      if (target !== rootReal) {
        throw new Error(
          `refusing to upgrade ${dir}: effective pnpm configuration redirects ${key} to ${JSON.stringify(value)} outside ${dir}`,
        );
      }
    }
  }
  for (const key of ['lockfile', 'useLockfile', 'use-lockfile'] as const) {
    const value = record[key];
    if (value === false || (typeof value === 'string' && value.trim().toLowerCase() === 'false')) {
      throw new Error(
        `refusing to upgrade ${dir}: effective pnpm configuration disables ${LOCKFILE} (${key}: false)`,
      );
    }
  }
}

async function defaultRunResolve(
  dir: string,
  env: NodeJS.ProcessEnv,
  expectedResolver: string,
): Promise<void> {
  const expectedVersion = parseRequiredPnpmVersion(expectedResolver);
  const actualVersion = await readActivePnpmVersion(dir, env);
  if (actualVersion !== expectedVersion) {
    throw new Error(
      `refusing to resolve with pnpm@${actualVersion}: candidate archive requires ${expectedResolver} ` +
        `(declare "packageManager": ${JSON.stringify(expectedResolver)} in package.json or run with pnpm ${expectedVersion} first on PATH)`,
    );
  }
  await assertEffectivePnpmConfig(dir, env);
  try {
    await execFileAsync('pnpm', ['install', '--lockfile-only', '--no-frozen-lockfile'], {
      cwd: dir,
      env,
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    const detail = `${err.stdout ?? ''}${err.stderr ?? ''}`.trim() || err.message || String(error);
    throw new Error(`pnpm install --lockfile-only failed:\n${detail}`);
  }
}

/**
 * Upgrade a consumer project's `@maquinista-dev/manifold` pin and peer/obligation
 * pins against a verified candidate `.tgz` archive with exact transactional
 * rollback on resolution, peer-graph, or lock-artifact-binding failure.
 */
export async function upgradeSite(options: UpgradeSiteOptions): Promise<UpgradeSiteResult> {
  const cwd = options.cwd ? resolve(options.cwd) : process.cwd();
  const root = resolve(cwd, options.root);

  // 1. Verify candidate archive bytes + sidecars + internal manifest/pins BEFORE reading/mutating consumer.
  const candidate = await verifyCandidateArchive({
    archive: options.archive,
    cwd,
    sha256: options.sha256,
    integrity: options.integrity,
  });

  // 2. Read consumer package.json and compute bound archive locator + pin plan.
  const manifestPath = join(root, 'package.json');
  if (!existsSync(manifestPath)) {
    throw new Error(`consumer package.json not found in ${root}`);
  }
  const originalManifestBytes = await readFile(manifestPath);
  let originalManifest: ConsumerManifest;
  try {
    originalManifest = JSON.parse(originalManifestBytes.toString('utf8')) as ConsumerManifest;
  } catch (error) {
    throw new Error(`consumer package.json in ${root} is malformed JSON: ${(error as Error).message}`);
  }

  const { archiveRealPath, locator } = computeArchiveLocator(root, candidate.archivePath, {
    absolute: options.absoluteArchive,
  });
  const { updated, changes } = computeUpdatedManifest(originalManifest, candidate, locator);

  const resolveEnv = options.env ?? process.env;
  if (!options.noResolve) {
    assertStandaloneLockfileLayout(root, resolveEnv);
  }

  if (options.dryRun) {
    return {
      root,
      archive: archiveRealPath,
      manifoldVersion: candidate.metadata.manifest.version,
      manifoldLocator: locator,
      integrity: candidate.digests.integrity,
      sha256: candidate.digests.sha256,
      digestSources: candidate.digestSources,
      changes,
      dryRun: true,
      resolved: false,
    };
  }

  const lockfilePath = join(root, LOCKFILE);
  const hadLockfile = existsSync(lockfilePath);
  const originalLockfileBytes = hadLockfile ? await readFile(lockfilePath) : null;

  const rollback = async (): Promise<void> => {
    if (options.keepOnError) return;
    await writeFile(manifestPath, originalManifestBytes);
    if (hadLockfile && originalLockfileBytes !== null) {
      await writeFile(lockfilePath, originalLockfileBytes);
    } else if (!hadLockfile) {
      await rm(lockfilePath, { force: true });
    }
  };

  try {
    await writeFile(manifestPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');

    if (options.noResolve) {
      return {
        root,
        archive: archiveRealPath,
        manifoldVersion: candidate.metadata.manifest.version,
        manifoldLocator: locator,
        integrity: candidate.digests.integrity,
        sha256: candidate.digests.sha256,
        digestSources: candidate.digestSources,
        changes,
        dryRun: false,
        resolved: false,
      };
    }

    if (options.runResolve) {
      await options.runResolve(root, resolveEnv);
    } else {
      await defaultRunResolve(root, resolveEnv, candidate.metadata.pins.resolver);
    }

    const lock = await readPnpmLock(root);
    const graph = checkStandaloneGraph(lock, updated);
    if (!graph.ok) {
      throw new Error(`standalone lockfile peer graph failed validation:\n${describeGraph(graph).join('\n')}`);
    }
    const lockTarball = verifyLockedArtifact({
      dir: root,
      lock,
      packageName: MANIFOLD_NAME,
      expectedSpecifier: locator,
      expectedArchivePath: archiveRealPath,
      expectedVersion: candidate.metadata.manifest.version,
      expectedIntegrity: candidate.digests.integrity,
    });

    return {
      root,
      archive: archiveRealPath,
      manifoldVersion: candidate.metadata.manifest.version,
      manifoldLocator: locator,
      integrity: candidate.digests.integrity,
      sha256: candidate.digests.sha256,
      digestSources: candidate.digestSources,
      changes,
      dryRun: false,
      resolved: true,
      lockTarball,
    };
  } catch (error) {
    await rollback();
    throw error;
  }
}
