import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { MANIFOLD } from './package-archive.mjs';

const exec = promisify(execFile);

// The complete legacy line at the 2026-12-09 retirement decision. These
// versions stay reserved even if an authoritative lookup stops listing one.
const RETIRED_VERSIONS = new Set(['0.1.0', '0.1.1', '0.2.0', '0.2.1', '0.2.2', '0.2.3', '0.3.0', '0.4.0']);
// Query processing before states it can move into so an in-flight record is
// seen before or after a forward status change. Recheck absence once.
const STATUS_ORDER = ['processing', 'error', 'default', 'deprecated', 'hidden', 'pending_destruction'];

export function requireArchiveTag(version, tag) {
  if (!/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(tag) || tag !== `v${version}`) {
    throw new Error(`release requires tag v${version}, got ${JSON.stringify(tag)}`);
  }
}

export function requireProtectedTagEvidence(artifact, tag, evidence) {
  requireArchiveTag(artifact.version, tag);
  if (evidence?.tag !== tag || evidence.source !== artifact.source || evidence.sha256 !== artifact.sha256
      || typeof evidence.pipeline !== 'string' || !/^[1-9]\d*$/.test(evidence.pipeline)
      || typeof evidence.job !== 'string' || !/^[1-9]\d*$/.test(evidence.job)) {
    throw new Error('archive lacks matching protected-tag retention evidence');
  }
}

export function protectedTagEvidence(artifact, env) {
  if (env.CI_COMMIT_REF_PROTECTED !== 'true' || env.CI_COMMIT_SHA !== artifact.source) {
    throw new Error('archive retention requires the protected tag job for the archive source');
  }
  const evidence = {
    tag: env.CI_COMMIT_TAG,
    source: artifact.source,
    sha256: artifact.sha256,
    pipeline: env.CI_PIPELINE_ID,
    job: env.CI_JOB_ID,
  };
  requireProtectedTagEvidence(artifact, env.CI_COMMIT_TAG, evidence);
  return evidence;
}

async function registryPage(status, page) {
  const host = process.env.MANIFOLD_LEGACY_REGISTRY_HOST;
  const projectId = process.env.MANIFOLD_LEGACY_REGISTRY_PROJECT_ID;
  if (!host || !projectId) {
    throw new Error('set MANIFOLD_LEGACY_REGISTRY_HOST and MANIFOLD_LEGACY_REGISTRY_PROJECT_ID to query the retired registry');
  }
  const query = `projects/${projectId}/packages?package_type=npm&status=${status}&per_page=100&page=${page}`;
  const { stdout } = await exec('glab', ['api', '--hostname', host, query], { timeout: 20_000 });
  return JSON.parse(stdout);
}

/** Verify exclusivity against the retired registry. GitHub is checked separately by the release owner. */
export async function requireUnusedLegacyVersion(version, readPage = registryPage) {
  if (RETIRED_VERSIONS.has(version)) throw new Error(`version ${version} was already published to the legacy registry`);
  try {
    for (let sweep = 0; sweep < 2; sweep += 1) {
      for (const status of STATUS_ORDER) {
        let page = 1;
        for (;;) {
          const records = await readPage(status, page);
          if (!Array.isArray(records) || records.some((record) =>
            typeof record?.package_type !== 'string' || typeof record.name !== 'string'
              || typeof record.version !== 'string' || !STATUS_ORDER.includes(record.status))) {
            throw new Error(`invalid registry results for ${status} page ${page}`);
          }
          if (records.some((record) => record.package_type === 'npm' && record.name === MANIFOLD && record.version === version)) {
            return false;
          }
          if (records.length < 100) break;
          page += 1;
          if (page > 100) throw new Error(`incomplete registry results for ${status}`);
        }
      }
    }
  } catch (error) {
    const detail = error.code ?? error.message;
    throw new Error(`authoritative legacy version evidence unavailable: ${detail}`);
  }
  return true;
}
