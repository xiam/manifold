/**
 * Standalone `pnpm-lock.yaml` v9.0 graph and locked-artifact validator.
 *
 * Mirrors `scripts/lib/pnpm-lock.mjs` and `scripts/lib/packed-consumer.mjs`'s
 * `lockedArtifact` contract inside `@maquinista-dev/manifold/tools` so
 * `manifold upgrade` can validate reachable peer snapshots and exact
 * candidate-archive path + SHA-512 integrity binding without repo scripts.
 */
import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import semver from 'semver';
import { parseAllDocuments } from 'yaml';

export const LOCKFILE = 'pnpm-lock.yaml';
export const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

export type LockDependencyEntry = {
  readonly specifier?: string;
  readonly version?: string;
};

export type LockImporter = {
  readonly dependencies?: Record<string, LockDependencyEntry>;
  readonly devDependencies?: Record<string, LockDependencyEntry>;
  readonly optionalDependencies?: Record<string, LockDependencyEntry>;
};

export type LockPackageInfo = {
  readonly version?: string;
  readonly resolution?: {
    readonly integrity?: string;
    readonly tarball?: string;
  };
  readonly peerDependencies?: Record<string, string>;
  readonly peerDependenciesMeta?: Record<string, { readonly optional?: boolean }>;
  readonly engines?: { readonly node?: string };
};

export type LockSnapshot = {
  readonly dependencies?: Record<string, string>;
  readonly optionalDependencies?: Record<string, string>;
};

export type PnpmLockDocument = {
  readonly lockfileVersion?: string;
  readonly settings?: Record<string, unknown>;
  readonly importers?: Record<string, LockImporter>;
  readonly packages?: Record<string, LockPackageInfo>;
  readonly snapshots?: Record<string, LockSnapshot>;
};

export type SelectedPackage = {
  readonly id: string;
  readonly snapshot: LockSnapshot;
  readonly info: LockPackageInfo;
  readonly version: string;
};

export type InvalidPeerEdge = {
  readonly from: string;
  readonly package: string;
  readonly range: string;
  readonly actual: string | undefined;
};

export type NestedPackageGroup = {
  readonly package: string;
  readonly versions: readonly string[];
};

export type StandaloneGraphResult = {
  readonly ok: boolean;
  readonly invalid: readonly InvalidPeerEdge[];
  readonly missing: readonly string[];
  readonly nested: readonly NestedPackageGroup[];
};

export async function readPnpmLock(dir: string): Promise<PnpmLockDocument> {
  // pnpm 12 can write a leading boot document with its own resolver packages.
  const raw = await readFile(join(dir, LOCKFILE), 'utf8');
  const documents = parseAllDocuments(raw).map((document) => {
    if (document.errors.length > 0) throw document.errors[0];
    return document.toJS() as PnpmLockDocument | null;
  });
  const lock = documents.find((document) => document?.settings && document.importers);
  if (lock?.lockfileVersion !== '9.0') {
    throw new Error('expected a pnpm v9.0 project lock document');
  }
  return lock;
}

export function packagesOf<T>(
  container:
    | {
        readonly dependencies?: Record<string, T>;
        readonly devDependencies?: Record<string, T>;
        readonly optionalDependencies?: Record<string, T>;
      }
    | undefined,
): Record<string, T> {
  const out: Record<string, T> = {};
  if (!container) return out;
  for (const field of DEPENDENCY_FIELDS) {
    const group = container[field];
    if (group && typeof group === 'object') Object.assign(out, group);
  }
  return out;
}

function packageKey(name: string, reference: string, packages: Record<string, LockPackageInfo>): string | undefined {
  const id = `${name}@${reference}`;
  if (!reference.startsWith('file:')) return `${name}@${reference.split('(')[0]}`;
  if (packages[id]) return id;
  // A local path can contain parentheses. Match the recorded package key
  // before the peer suffix, preferring the longest matching path.
  const prefix = `${name}@file:`;
  let match: string | undefined;
  for (const key of Object.keys(packages)) {
    if (key.startsWith(prefix) && id.startsWith(`${key}(`) && (!match || key.length > match.length)) {
      match = key;
    }
  }
  return match;
}

export function selectedPackage(
  name: string,
  reference: string,
  lock: PnpmLockDocument,
): SelectedPackage | null {
  const id = `${name}@${reference}`;
  const snapshot = lock.snapshots?.[id];
  const key = packageKey(name, reference, lock.packages ?? {});
  const info = key ? lock.packages?.[key] : undefined;
  if (info && snapshot && key) {
    return { id, snapshot, info, version: info.version ?? key.slice(name.length + 1) };
  }
  return null;
}

/**
 * Validate the reachable standalone registry/tarball graph: direct manifest
 * specs, references, and the peer edges of each selected snapshot.
 */
export function checkStandaloneGraph(
  lock: PnpmLockDocument,
  manifest: {
    readonly dependencies?: Record<string, string>;
    readonly devDependencies?: Record<string, string>;
    readonly optionalDependencies?: Record<string, string>;
  },
): StandaloneGraphResult {
  const invalid: InvalidPeerEdge[] = [];
  const missing: string[] = [];
  const versions = new Map<string, Set<string>>();
  const visited = new Set<string>();
  const root = packagesOf(lock.importers?.['.']);

  function walk(name: string, reference: string, from: string): void {
    const selected = selectedPackage(name, reference, lock);
    if (!selected) {
      missing.push(`${from} references a missing snapshot ${name}@${reference}`);
      return;
    }
    if (visited.has(selected.id)) return;
    visited.add(selected.id);
    const { info, snapshot, version } = selected;
    let seen = versions.get(name);
    if (!seen) {
      seen = new Set<string>();
      versions.set(name, seen);
    }
    seen.add(version);

    const deps = packagesOf(snapshot);
    for (const [peer, range] of Object.entries(info.peerDependencies ?? {})) {
      const peerRef = deps[peer];
      if (!peerRef && info.peerDependenciesMeta?.[peer]?.optional === true) continue;
      const actual = peerRef ? selectedPackage(peer, peerRef, lock)?.version : undefined;
      if (!actual || !semver.satisfies(actual, range)) {
        invalid.push({ from: selected.id, package: peer, range, actual });
      }
    }
    for (const [child, childRef] of Object.entries(deps)) {
      walk(child, childRef, selected.id);
    }
  }

  for (const [name, specifier] of Object.entries(packagesOf(manifest))) {
    const direct = root[name];
    if (typeof direct?.version !== 'string') {
      missing.push(`root manifest dependency ${name}@${specifier} is missing in the lock`);
      continue;
    }
    if (direct.specifier !== specifier) {
      invalid.push({ from: 'root manifest', package: name, range: specifier, actual: direct.specifier });
    } else if (semver.validRange(specifier)) {
      const actual = selectedPackage(name, direct.version, lock)?.version;
      if (actual && !semver.satisfies(actual, specifier)) {
        invalid.push({ from: 'root manifest', package: name, range: specifier, actual });
      }
    }
    walk(name, direct.version, 'root manifest');
  }

  const nested: NestedPackageGroup[] = [...versions]
    .filter(([, vers]) => vers.size > 1)
    .map(([name, vers]) => ({ package: name, versions: [...vers].sort() }));
  return { ok: invalid.length === 0 && missing.length === 0, invalid, missing, nested };
}

export function describeGraph(result: Pick<StandaloneGraphResult, 'invalid' | 'missing'>): string[] {
  return [
    ...result.invalid.map(
      ({ package: name, actual, range, from }) =>
        `invalid: ${name}@${actual ?? '(missing)'} does not satisfy ${range}, required by ${from}`,
    ),
    ...result.missing,
  ];
}

function canonicalExistingPath(targetPath: string): string {
  try {
    return realpathSync(targetPath);
  } catch {
    return resolve(targetPath);
  }
}

export type VerifyLockedArtifactInput = {
  readonly dir: string;
  readonly lock: PnpmLockDocument;
  readonly packageName: string;
  readonly expectedSpecifier: string;
  readonly expectedArchivePath: string;
  readonly expectedVersion: string;
  readonly expectedIntegrity: string;
};

/**
 * Verify that `pnpm-lock.yaml` binds the root dependency to the exact verified
 * candidate archive path, version, and SHA-512 SRI integrity.
 */
export function verifyLockedArtifact(input: VerifyLockedArtifactInput): string {
  const { dir, lock, packageName, expectedSpecifier, expectedArchivePath, expectedVersion, expectedIntegrity } = input;
  const direct = lock.importers?.['.']?.dependencies?.[packageName];
  const selected = direct?.version ? selectedPackage(packageName, direct.version, lock) : null;
  const locked = selected?.info;
  const tarball = locked?.resolution?.tarball;

  if (!direct || direct.specifier !== expectedSpecifier) {
    throw new Error(
      `lockfile specifier for ${packageName} is ${JSON.stringify(direct?.specifier)}, expected ${JSON.stringify(expectedSpecifier)}`,
    );
  }
  if (!tarball || !tarball.startsWith('file:')) {
    throw new Error(`lockfile resolution for ${packageName} does not reference a local file: tarball (${JSON.stringify(tarball)})`);
  }
  const lockedPath = canonicalExistingPath(resolve(dir, tarball.slice('file:'.length)));
  const expectedPath = canonicalExistingPath(expectedArchivePath);
  if (lockedPath !== expectedPath) {
    throw new Error(`lockfile resolves ${packageName} to ${lockedPath}, which disagrees with verified archive ${expectedPath}`);
  }
  if (locked?.version !== expectedVersion) {
    throw new Error(`lockfile records ${packageName}@${locked?.version ?? '(missing)'}, expected ${expectedVersion}`);
  }
  if (locked.resolution?.integrity !== expectedIntegrity) {
    throw new Error(
      `lockfile integrity for ${packageName} (${locked.resolution?.integrity ?? '(missing)'}) differs from verified archive SHA-512 (${expectedIntegrity})`,
    );
  }
  return tarball;
}
