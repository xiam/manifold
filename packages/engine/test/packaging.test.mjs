/**
 * What the published tarball owes, asserted from inside the package.
 *
 * `scripts/lib/package-archive.mjs` checks the *assembled* tarball in CI. This
 * suite checks the things that make that tarball correct in the first place and
 * that drift silently between releases — a copied licence file, an exports map
 * that stopped agreeing with `files`, a Node floor the lockfile did not carry, a
 * parser pin that drifted outside the range `sanitize-html` declares, a version
 * that no longer matches the in-repository consumer's pin.
 *
 * "Silently" is the whole selection rule. Every assertion here guards something
 * that a clean install and a green pipeline report as fine.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import semver from 'semver';
import { readPnpmLock } from '../../../scripts/lib/pnpm-lock.mjs';

const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = join(PKG_ROOT, '..', '..');

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));

/**
 * The installed package directory a resolved entry point belongs to: the
 * nearest ancestor that is a direct child of a `node_modules`, scope directory
 * included. Entry-point depth is the package's business and varies between
 * versions of the same package, so it cannot be assumed.
 */
function packageRootOf(resolvedFile) {
  let dir = dirname(resolvedFile);
  while (dir !== dirname(dir)) {
    const parent = dirname(dir);
    if (basename(parent) === 'node_modules') return dir;
    // A scoped package sits one level deeper: node_modules/@scope/name.
    if (basename(dirname(parent)) === 'node_modules' && basename(parent).startsWith('@')) return dir;
    dir = parent;
  }
  throw new Error(`${resolvedFile} does not sit inside a node_modules package`);
}

test('the package LICENSE is byte-identical to the repository root LICENSE', async () => {
  // npm copies LICENSE into a tarball only from the *package* root, so the
  // package carries its own copy. Two copies of a licence are two things that
  // can disagree, and a tarball claiming different terms from the repository it
  // came from is the kind of defect nobody reads closely enough to notice.
  const [root, pkg] = await Promise.all([
    readFile(join(REPO_ROOT, 'LICENSE')),
    readFile(join(PKG_ROOT, 'LICENSE')),
  ]);
  assert.ok(
    root.equals(pkg),
    'LICENSE and packages/engine/LICENSE have drifted — copy the root file over the package one',
  );
});

test('every exports target is covered by files, JS subpaths have types+import, and theme exports are valid', async () => {
  const manifest = await readJson(join(PKG_ROOT, 'package.json'));
  const included = manifest.files;
  assert.ok(Array.isArray(included) && included.length > 0, 'the manifest must declare `files`');

  const covered = (target) => {
    const clean = target.replace(/^\.\//, '');
    return included.some((entry) => clean === entry || clean.startsWith(`${entry}/`));
  };

  for (const [subpath, conditions] of Object.entries(manifest.exports)) {
    if (typeof conditions === 'string') {
      assert.match(conditions, /^\.\/themes\/.+\.(astro|css)$/, `${subpath} string export must target a .astro or .css file under ./themes/`);
      assert.equal(subpath, conditions, `theme export key ${subpath} should match its path ${conditions}`);
      assert.ok(covered(conditions), `${subpath} resolves to ${conditions}, which no "files" entry ships`);
      assert.ok(existsSync(join(PKG_ROOT, conditions)), `${subpath} target ${conditions} does not exist on disk`);
      continue;
    }
    assert.ok(conditions && typeof conditions === 'object', `${subpath} export target must be an object or theme file path`);
    assert.ok(conditions.types, `${subpath} declares no "types" condition`);
    assert.ok(conditions.import, `${subpath} declares no "import" condition`);
    for (const target of [conditions.types, conditions.import]) {
      assert.ok(covered(target), `${subpath} resolves to ${target}, which no "files" entry ships`);
    }
  }

  assert.ok(manifest.bin?.manifold, 'the manifest must declare bin.manifold');
  for (const [name, target] of Object.entries(manifest.bin)) {
    assert.ok(covered(target), `bin.${name} resolves to ${target}, which no "files" entry ships`);
    const content = await readFile(join(PKG_ROOT, target), 'utf8');
    assert.ok(content.startsWith('#!/usr/bin/env node\n'), `bin.${name} (${target}) must start with #!/usr/bin/env node`);
  }

  // Packaged themes carry NOTICE, font OFL licenses, PROVENANCE, and valid relative references.
  assert.ok(included.includes('themes'), '`themes` must ship in `files`');
  assert.ok(included.includes('NOTICE'), '`NOTICE` must ship in `files`');
  const notice = await readFile(join(PKG_ROOT, 'NOTICE'), 'utf8');
  for (const phrase of ['SIL Open Font License', 'Source Serif 4', 'IBM Plex Mono', 'Inter', 'JetBrains Mono']) {
    assert.ok(notice.includes(phrase), `NOTICE must mention ${phrase}`);
  }
  for (const rel of [
    'themes/ledger/fonts/OFL-SourceSerif4.md',
    'themes/ledger/fonts/OFL-IBMPlexMono.txt',
    'themes/ledger/fonts/PROVENANCE.md',
    'themes/harbor/fonts/OFL-Inter.txt',
    'themes/harbor/fonts/OFL-JetBrainsMono.txt',
    'themes/harbor/fonts/PROVENANCE.md',
  ]) {
    assert.ok(existsSync(join(PKG_ROOT, rel)), `required theme attribution file missing: ${rel}`);
  }

  const themeEntries = await readdir(join(PKG_ROOT, 'themes'), { recursive: true, withFileTypes: true });
  for (const entry of themeEntries) {
    if (!entry.isFile()) continue;
    const abs = join(entry.parentPath, entry.name);
    const rel = abs.slice(PKG_ROOT.length + 1).replaceAll('\\', '/');
    if (rel.endsWith('.astro')) {
      const source = await readFile(abs, 'utf8');
      const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)?.[1] ?? '';
      for (const pattern of [/\bfrom\s*['"]([^'"]+)['"]/g, /\bimport\s*['"]([^'"]+)['"]/g, /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g]) {
        for (const match of frontmatter.matchAll(pattern)) {
          const spec = match[1];
          if (spec.startsWith('.')) {
            const target = posix.normalize(posix.join(posix.dirname(rel), spec));
            assert.ok(!target.startsWith('..'), `${rel} relative import ${spec} escapes the package`);
            assert.ok(existsSync(join(PKG_ROOT, target)), `${rel} relative import ${spec} (${target}) does not exist`);
          }
        }
      }
    } else if (rel.endsWith('.css')) {
      const source = (await readFile(abs, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
      for (const match of source.matchAll(/url\(\s*(?:'([^']*)'|"([^"]*)"|([^)'"\s]+))\s*\)/gi)) {
        const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
        if (!raw || raw.startsWith('data:') || raw.startsWith('#')) continue;
        assert.ok(!/^(?:https?:)?\/\//i.test(raw), `${rel} must not reference remote URL ${raw}`);
        const target = posix.normalize(posix.join(posix.dirname(rel), raw.replace(/[?#][\s\S]*$/, '')));
        assert.ok(!target.startsWith('..'), `${rel} CSS url ${raw} escapes the package`);
        assert.ok(existsSync(join(PKG_ROOT, target)), `${rel} CSS url ${raw} (${target}) does not exist`);
      }
    }
  }
});

test('src ships alongside dist, because the emitted maps point into it', async () => {
  // tsc emits .js.map and .d.ts.map whose `sources` entries are ../src/*.ts.
  // Shipping the maps without the sources lands a consumer's stack trace and its
  // go-to-definition on nothing, which is worse than shipping no maps at all —
  // the tooling reports a file it cannot open rather than declining to guess.
  const manifest = await readJson(join(PKG_ROOT, 'package.json'));
  assert.ok(manifest.files.includes('dist'), '`dist` must ship');
  assert.ok(manifest.files.includes('src'), '`src` must ship, or the shipped source maps resolve to nothing');
  const tsconfig = await readJson(join(PKG_ROOT, 'tsconfig.json'));
  assert.equal(tsconfig.compilerOptions.sourceMap, true);
  assert.equal(tsconfig.compilerOptions.declarationMap, true);
});

test('the package refuses publication to any npm registry', async () => {
  const manifest = await readJson(join(PKG_ROOT, 'package.json'));
  assert.equal(manifest.private, true);
  assert.equal(manifest.publishConfig, undefined);
});

test('the published manifest declares the Node floor, and it agrees with the root', async () => {
  // #6: before 0.2.0 this manifest declared no `engines`. The root declares it
  // and is never published, so the only statement of the floor a consumer's npm
  // could read about *manifold* was second-hand — inherited from the exact peer
  // `astro` (`7.2.0` then, `7.3.2` since #1, `7.4.1` since #41), which declares the same floor
  // itself either way. Declaring it here makes
  // the package self-describing, so it reports its own requirement where the
  // peer's copy does not reach: astro absent, peer enforcement bypassed, or a
  // tree that resolves astro some other way.
  //
  // This assertion is the point of the fix rather than a detail of it. The
  // defect #6 names is "a guarantee asserted in prose that the code does not
  // provide"; declaring the floor without a guard that keeps it declared would
  // reproduce exactly that, one level up.
  const [manifest, root] = await Promise.all([
    readJson(join(PKG_ROOT, 'package.json')),
    readJson(join(REPO_ROOT, 'package.json')),
  ]);
  assert.ok(
    manifest.engines?.node,
    'the published manifest must declare engines.node — without it the package states no ' +
      'floor of its own and relies on the astro peer happening to declare the same one',
  );
  // The two must not drift: the root is what contributors are held to, the
  // published manifest is what consumers are held to, and they are the same
  // requirement — Astro's floor.
  assert.equal(
    manifest.engines.node,
    root.engines?.node,
    `published manifest requires node ${manifest.engines.node} but the workspace root requires ` +
      `${root.engines?.node} — contributors and consumers must be held to the same floor`,
  );

  // A local importer does not serialize engines in a pnpm lockfile.
  // The locked Astro peer still independently records the same floor.
  const lock = await readPnpmLock(REPO_ROOT);
  const astro = manifest.peerDependencies.astro;
  assert.equal(lock.packages[`astro@${astro}`].engines.node, manifest.engines.node);

});

test('the parser pin stays inside the range sanitize-html declares', async () => {
  // This is a DEPENDENCY-HYGIENE check, and saying so precisely is the point.
  // Two earlier drafts claimed more and could not support it.
  //
  // The manifest used to say manifold takes `htmlparser2` directly *because*
  // `sanitize-html` uses it — "so the feed's checks and the feed's sanitiser
  // agree about what the document is". Two cross-model rounds argued over how
  // to enforce that agreement before anyone checked whether the code needs it.
  // It does not. Every comparison manifold makes is between two parses by its
  // OWN parser:
  //
  //     const expected  = componentRegions(rendered);    // manifold's parser
  //     const survivors = componentRegions(sanitised);   // manifold's parser
  //
  // `sanitize-html`'s internal parser produces the sanitised string and then
  // takes no part in any verdict. Verified rather than reasoned: with the
  // sanitiser forced onto `htmlparser2@10.1.0` while manifold stayed on
  // `12.0.0` — different MAJORS — surfaces (33), transform (11), verify (5),
  // content-policy, metadata and public-api all passed unchanged, and
  // `check:consumers` reported 0 findings end to end.
  //
  // So what remains is worth keeping for a smaller and true reason: the two
  // requirements must OVERLAP. An overlapping range permits npm to deduplicate
  // where its topology allows, and refuses a pin that would force the sanitiser
  // and this package onto incompatible parser versions. It does not promise one
  // copy — npm owns the topology, and a packed consumer with its own parser
  // gets a private copy under each. The constraint is also the earliest signal
  // that upstream moved its own requirement, which is exactly what happened at
  // 2.17.6, when the range went `^10.1.0` -> `^12.0.0`.
  //
  // It reads the two MANIFESTS, so no hoisting decision can make it pass or
  // fail wrongly, and it holds in a consumer's tree as well as in ours. An
  // earlier draft asserted instead that both resolve to one installed FILE; a
  // review packed this head into a consumer that already had
  // `htmlparser2@10.1.0` and showed that is not the package's claim to make —
  // ordinary `dependencies` do not own a consumer's topology.
  const [manifest, sanitizer] = await Promise.all([
    readJson(join(PKG_ROOT, 'package.json')),
    readJson(join(packageRootOf(createRequire(join(PKG_ROOT, 'package.json')).resolve('sanitize-html')), 'package.json')),
  ]);
  const pin = manifest.dependencies.htmlparser2;
  const range = sanitizer.dependencies?.htmlparser2;

  assert.ok(range, `sanitize-html@${sanitizer.version} no longer depends on htmlparser2 — recheck this pin's rationale, which assumes it does`);
  assert.ok(
    semver.valid(pin),
    `packages/engine pins htmlparser2 as "${pin}", which is a range — every runtime pin here is exact`,
  );
  assert.ok(
    semver.satisfies(pin, range),
    `htmlparser2@${pin} is outside sanitize-html@${sanitizer.version}'s declared "${range}", so an ` +
      'install carries two copies of the parser instead of one. Upstream has moved its requirement: ' +
      'move this pin to a version inside that range in the same commit, and regenerate the lockfile',
  );
});

test("in this repository's own install, the parser is deduplicated to one copy", async () => {
  // The hygiene check above, observed in the tree it governs: satisfying the
  // range is what LETS npm dedupe, and this is the assertion that it actually
  // did. A split here means the lockfile was updated in place rather than
  // regenerated — the failure mode that produced three `htmlparser2`
  // directories while every manifest stayed satisfied.
  //
  // It is deliberately NOT a correctness claim and NOT a promise to consumers.
  // Manifold's verdicts do not depend on which build `sanitize-html` parses
  // with (see the test above), and a packed consumer that already has its own
  // `htmlparser2` legitimately gives each of them a private copy.
  const requireFromPackage = createRequire(join(PKG_ROOT, 'package.json'));
  const requireFromSanitizer = createRequire(requireFromPackage.resolve('sanitize-html'));
  const ours = requireFromPackage.resolve('htmlparser2');
  const theirs = requireFromSanitizer.resolve('htmlparser2');

  assert.equal(
    ours,
    theirs,
    'in this workspace, manifold and sanitize-html resolve different htmlparser2 installations —\n' +
      `  manifold:      ${ours}\n` +
      `  sanitize-html: ${theirs}\n` +
      'regenerate pnpm-lock.yaml from scratch rather than updating it in place; an in-place ' +
      'update preserves the previous hoist and splits the tree',
  );

  // And that shared instance must be the exact version the manifest declares,
  // or the pin is decorative and the lockfile is the real authority. (`pnpm install --frozen-lockfile`
  // reconciles less between manifest and lockfile than it looks like it does;
  // #6 shipped a fully green pipeline with `engines` missing from the lockfile
  // for exactly that reason.)
  //
  // `packageRootOf` rather than a fixed `..` from the entry point: the versions
  // this suite exists to tell apart do not agree on entry-point depth — 12.0.0
  // resolves to `dist/index.js`, 10.1.0 to `dist/commonjs/index.js` — so a
  // fixed hop would read the wrong manifest, or none, in precisely the case
  // being checked.
  const manifest = await readJson(join(PKG_ROOT, 'package.json'));
  const resolved = await readJson(join(packageRootOf(ours), 'package.json'));
  assert.equal(
    resolved.version,
    manifest.dependencies.htmlparser2,
    `the manifest pins htmlparser2@${manifest.dependencies.htmlparser2} but ${ours} is ` +
      `${resolved.version} — the declared pin and the installed tree disagree`,
  );
});

test('the in-repository consumer pins the exact version this package declares', async () => {
  // The workspace protocol requires this version locally and refuses
  // registry fallback when the local package does not match it.
  const [pkg, tidepool] = await Promise.all([
    readJson(join(PKG_ROOT, 'package.json')),
    readJson(join(REPO_ROOT, 'examples', 'tidepool', 'package.json')),
  ]);
  assert.equal(
    tidepool.dependencies[pkg.name],
    `workspace:${pkg.version}`,
    `examples/tidepool pins ${pkg.name}@${tidepool.dependencies[pkg.name]} but the package is ${pkg.version} — ` +
      'the version, the pin, and the lockfile move in one commit',
  );
});
