import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import semver from 'semver';
import { parseAllDocuments } from 'yaml';

export const LOCKFILE = 'pnpm-lock.yaml';
export const dependencyFields = ['dependencies', 'devDependencies', 'optionalDependencies'];

export async function readPnpmLock(dir) {
  // pnpm 12 can write a leading boot document with its own resolver packages.
  const documents = parseAllDocuments(await readFile(join(dir, LOCKFILE), 'utf8')).map((document) => {
    if (document.errors.length) throw document.errors[0];
    return document.toJS();
  });
  const lock = documents.find((document) => document?.settings && document.importers);
  if (lock?.lockfileVersion !== '9.0') throw new Error('expected a pnpm v9.0 project lock document');
  return lock;
}

export function packagesOf(importer) {
  return Object.assign({}, ...dependencyFields.map((field) => importer?.[field]));
}

function packageKey(name, reference, packages) {
  const id = `${name}@${reference}`;
  if (!reference.startsWith('file:')) return `${name}@${reference.split('(')[0]}`;
  if (packages[id]) return id;
  // A local path can contain parentheses. Match the recorded package key
  // before the peer suffix, preferring the longest matching path.
  const prefix = `${name}@file:`;
  let match;
  for (const key of Object.keys(packages)) {
    if (key.startsWith(prefix) && id.startsWith(`${key}(`) && (!match || key.length > match.length)) match = key;
  }
  return match;
}

export function selectedPackage(name, reference, lock) {
  const id = `${name}@${reference}`;
  const snapshot = lock.snapshots?.[id];
  const key = packageKey(name, reference, lock.packages ?? {});
  const info = lock.packages?.[key];
  if (info && snapshot) return { id, snapshot, info, version: info.version ?? key.slice(name.length + 1) };
  return null;
}

/**
 * Validate the reachable standalone registry/tarball graph: direct manifest
 * specs, references, and the peer edges of each selected snapshot. Snapshot
 * references preserve peer contexts, so checking a name anywhere in the lock
 * cannot satisfy an edge from a different instance.
 */
export function checkStandaloneGraph(lock, manifest) {
  const invalid = [];
  const missing = [];
  const versions = new Map();
  const visited = new Set();
  const root = packagesOf(lock.importers['.']);

  function walk(name, reference, from) {
    const selected = selectedPackage(name, reference, lock);
    if (!selected) {
      missing.push(`${from} references a missing snapshot ${name}@${reference}`);
      return;
    }
    if (visited.has(selected.id)) return;
    visited.add(selected.id);
    const { info, snapshot, version } = selected;
    if (!versions.has(name)) versions.set(name, new Set());
    versions.get(name).add(version);

    const deps = packagesOf(snapshot);
    for (const [peer, range] of Object.entries(info.peerDependencies ?? {})) {
      const reference = deps[peer];
      if (!reference && info.peerDependenciesMeta?.[peer]?.optional === true) continue;
      const actual = reference && selectedPackage(peer, reference, lock)?.version;
      if (!actual || !semver.satisfies(actual, range)) {
        invalid.push({ from: selected.id, package: peer, range, actual });
      }
    }
    for (const [child, reference] of Object.entries(deps)) walk(child, reference, selected.id);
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

  const nested = [...versions]
    .filter(([, versions]) => versions.size > 1)
    .map(([name, versions]) => ({ package: name, versions: [...versions].sort() }));
  return { ok: invalid.length === 0 && missing.length === 0, invalid, missing, nested };
}

export function describeGraph({ invalid, missing }) {
  return [
    ...invalid.map(({ package: name, actual, range, from }) =>
      `invalid: ${name}@${actual ?? '(missing)'} does not satisfy ${range}, required by ${from}`),
    ...missing,
  ];
}
