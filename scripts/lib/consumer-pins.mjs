/** Compare declared consumer pins and recognize the resolver's peer diagnostic. */
import semver from 'semver';

const EXACT = /^\d+\.\d+\.\d+$/;

/**
 * What the strict fixture must pin (D4): manifold at the contract's version,
 * every peer exactly, every obligation exactly and inside its constraint, and
 * nothing as a range. Returns problems; empty is complete.
 *
 * @param {object} manifest  The fixture's package.json, parsed.
 * @param {object} pins      consumer-pins.json, parsed.
 * @param {{ name?: string, label?: string }} [options]
 */
export function fixtureCompleteness(manifest, pins, { name = '@maquinista-dev/manifold', label = 'examples/strict-consumer' } = {}) {
  const problems = [];
  const deps = manifest.dependencies ?? {};
  if (deps[name] !== pins.manifold) {
    problems.push(`${label} pins ${name}@${deps[name] ?? '(nothing)'}; the contract is for ${pins.manifold}`);
  }
  for (const [peer, version] of Object.entries(pins.peers ?? {})) {
    if (deps[peer] !== version) problems.push(`${label} pins ${peer}@${deps[peer] ?? '(nothing)'}; manifold peers on exactly ${version}`);
  }
  for (const o of pins.obligations ?? []) {
    const pinned = deps[o.package];
    const what = `${o.package} (${o.constraint}${o.optional ? ', optional' : ''}), an obligation declared by ${o.declaredBy}`;
    if (pinned === undefined) {
      problems.push(`${label} does not pin ${what} — pin it exactly to exercise this obligation`);
    } else if (!EXACT.test(pinned)) {
      problems.push(`${label} pins ${o.package}@${pinned}, a range — the fixture pins exactly, as a strict consumer does`);
    } else if (!semver.satisfies(pinned, o.constraint)) {
      problems.push(`${label} pins ${o.package}@${pinned}, outside ${what}`);
    }
  }
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    for (const [pkg, spec] of Object.entries(manifest[field] ?? {})) {
      if (!EXACT.test(spec)) problems.push(`${label} ${field} ${pkg}@${spec} is not an exact pin`);
    }
  }
  return problems;
}

/**
 * The static comparison (D6): for each obligation and peer, what this
 * consumer's own pin says about it. Advisory — it names the obligation in
 * human terms; pnpm decides. Returns `{ level: 'ok'|'note'|'conflict', text }`.
 */
export function advisory(manifest, pins) {
  const deps = { ...(manifest.devDependencies ?? {}), ...(manifest.dependencies ?? {}) };
  const lines = [];
  for (const [peer, version] of Object.entries(pins.peers ?? {})) {
    const pinned = deps[peer];
    if (pinned === undefined) lines.push({ level: 'conflict', text: `peer ${peer}@${version} is not pinned` });
    else if (pinned !== version) lines.push({ level: 'conflict', text: `peer ${peer}: pinned ${pinned}, manifold peers on exactly ${version}` });
  }
  for (const o of pins.obligations ?? []) {
    const pinned = deps[o.package];
    if (pinned === undefined) {
      const optional = o.optional ? ', optional' : '';
      lines.push({ level: 'note', text: `${o.package} is not pinned (${o.constraint} from ${o.declaredBy}${optional})` });
    } else if (!semver.validRange(pinned) || !semver.intersects(pinned, o.constraint)) {
      lines.push({ level: 'conflict', text: `${o.package}@${pinned} is outside ${o.constraint}, required by ${o.declaredBy}` });
    } else {
      lines.push({ level: 'ok', text: `${o.package}@${pinned} satisfies ${o.constraint} (from ${o.declaredBy})` });
    }
  }
  return lines;
}

/** Require the named peer, installed version, wanted version and dependent. */
export function peerMismatch(output, peer, installed, wanted, dependent) {
  if (!output.includes('ERR_PNPM_PEER_DEP_ISSUES')) return false;
  const sections = output.split(/^.*unmet peer /m).slice(1);
  return sections.some((section) => {
    const [name, ...lines] = section.split('\n').map((line) => line.trim());
    const install = lines.findIndex((line) => line === `Installed: ${installed}`);
    const range = lines.indexOf(`${wanted}:`);
    return name === peer && install !== -1 && range > install && lines[range + 1]?.startsWith(`${dependent}@`);
  });
}
