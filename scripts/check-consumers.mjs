/**
 * The conformance harness.
 *
 * The engine is proven reusable when a publication that is visibly and
 * editorially unlike the one it was extracted from builds from the same API
 * without copying an implementation file. This script asserts exactly that, in
 * two phases:
 *
 *   Phase 1 — the boundary holds one way: the package imports **no file from
 *     any consumer**, by package name or by relative path. A package that
 *     reached back into a consumer would not be reusable; it would have
 *     absorbed it.
 *
 *   Phase 2 — the boundary holds the other way: the package's own contract
 *     checks (the `@maquinista-dev/manifold/verify` division) pass over the
 *     consumer's built output, judged against *its own* declared licence and
 *     its own drafts. A rule that only held for the publication the code came
 *     from would be site policy wearing an engine's clothes; running it over a
 *     different publication is what tells the two apart.
 *
 * Tidepool is the in-repository consumer proof, so its row is load-bearing
 * rather than decorative: it proves that the boundary holds from the outside
 * (external consumers run the same `@maquinista-dev/manifold/verify` checks in
 * their own CI, per docs/manual/posts.md § 7a). Both `astro build` and
 * `astro check` run over Tidepool so typed consumption of the package is
 * proven alongside runtime output.
 *
 * It is deliberately not a whole guideline suite. This harness runs the
 * manifold-owned conformance assertions (draft exclusion and content-licence
 * propagation) imported from `@maquinista-dev/manifold/verify`.
 *
 *   Phase 3 — the same holds under a site prefix: the
 *     consumer is built again for `/kestrel`, into a separate temporary
 *     output directory, and must lay out `dist/` exactly as its root build does,
 *     pass the same Phase 2 checks, and keep every same-origin URL a browser or
 *     crawler would follow — every href, src and srcset candidate, canonical
 *     and RSS alternate link, JSON-LD URL, and every URL in its text and XML
 *     surfaces — under the prefix (scripts/lib/site-prefix.mjs). Two kinds of
 *     negative control prove that scan has teeth: a template href written
 *     without the prefix, built from a mutated copy, and surface URLs written
 *     without the join helper, simulated by patching the built text. Tidepool
 *     is posts-only and has no document catalog, so it carries no engine
 *     relative-link proof; examples/project-site does (check:project-site).
 *
 * Run from the repository root: `pnpm run check:consumers`. The package is built
 * first by the `precheck:consumers` hook; this script builds the consumer
 * itself.
 */

import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { parse as parseYaml } from 'yaml';
import {
  draftFileEmitted,
  draftLeaks,
  feedStatesLicence,
  pageStatesLicence,
  textStatesLicence,
} from '@maquinista-dev/manifold/verify';

import { readBuild } from './lib/compare-builds.mjs';
import { layoutFindings, patchedBuild, prefixedBuildFindings } from './lib/site-prefix.mjs';

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const ENGINE_PKG = join(REPO_ROOT, 'packages', 'engine');

/** The site prefix Phase 3 builds every consumer for. ASCII, so Astro 7.4.1 serves it. */
const PREFIX = '/kestrel';

/**
 * The consumers this repository holds. One: the example publication that exists
 * to prove the boundary. A second in-repository consumer would be one more row;
 * external consumers run these same checks from their own repositories.
 */
const CONSUMERS = [
  {
    name: 'Tidepool Field Notes (example)',
    root: 'examples/tidepool',
    consts: 'examples/tidepool/src/consts.ts',
    manifest: 'examples/tidepool/package.json',
    posts: 'examples/tidepool/src/content/posts',
    dist: 'examples/tidepool/dist',
    // The repository grant for this consumer's writing, read to prove the
    // content licence is actually granted rather than only echoed by SITE.
    licenseContent: 'examples/tidepool/LICENSE-CONTENT',
    // Nobody else builds or type-checks the fixture, so the harness does both —
    // its typed use of the package is a regression gate here (both build it, and
    // `astro check` proves it consumes the package's types, not just its values).
    build: ['pnpm', '--filter', '@example/tidepool', 'run', 'build'],
    check: ['pnpm', '--filter', '@example/tidepool', 'run', 'check'],
    // Phase 3: the variable the consumer reads its site prefix from (src/consts.ts),
    // and a template link the unprefixed-href control rewrites in a copy.
    prefixVariable: 'TIDEPOOL_BASE',
    feedAlternate: true,
    unprefixedHref: { file: 'src/components/Masthead.astro', from: "href={sitePath('/')}", to: 'href="/"' },
  },
];

// ---------------------------------------------------------------------------
// Small filesystem helpers.
// ---------------------------------------------------------------------------

/** Every file under `dir`, as paths relative to `dir` with `/` separators. */
async function walk(dir) {
  const out = [];
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    out.push(relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'));
  }
  return out;
}

/** Visible text of an HTML document: tags removed, whitespace kept for the engine to flatten. */
const htmlToText = (html) =>
  html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');

/**
 * Findings for any surface a consumer *declares* in `publishedSurfaces` but did
 * not build. Pure over its inputs, so the self-test can prove it fires.
 *
 * Without this the harness only ever asserts over files that happen to exist:
 * deleting a route would delete both the output and every assertion about it,
 * and Phase 2 would stay green while the consumer no longer builds a surface it
 * owes. A declaration the build silently stopped honouring is exactly the
 * failure this check exists to catch.
 */
function missingSurfaces(declared, presentFiles, where) {
  const present = new Set(presentFiles);
  return declared
    .filter((surface) => !present.has(surface))
    .map((surface) => ({
      guideline: 'Published surfaces',
      where,
      detail: `declares "${surface}" in publishedSurfaces but the build emitted no such file — a declared surface the build stopped honouring`,
    }));
}

/** The raw `publishedSurfaces` value a consumer's manifest declares (may be absent/malformed). */
async function declaredSurfaces(manifestPath) {
  const manifest = JSON.parse(await readFile(join(REPO_ROOT, manifestPath), 'utf8'));
  return manifest.publishedSurfaces;
}

/**
 * A finding when a consumer declares no usable `publishedSurfaces`. Pure over its
 * input, so the self-test can prove it fires.
 *
 * The declaration is the contract, so an **absent or malformed** one must fail
 * closed rather than becoming an empty obligation set — otherwise deleting the
 * declaration deletes every fixed-surface assertion with it and the harness
 * reports full conformance over a consumer that stopped publishing.
 */
function declarationFindings(value, where) {
  if (!Array.isArray(value) || value.length === 0) {
    return [
      {
        guideline: 'Published surfaces',
        where,
        detail:
          'declares no non-empty publishedSurfaces array — the declaration is the contract, so an absent or ' +
          'malformed one must fail rather than silently become an empty obligation',
      },
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------
// Phase 1 — the engine imports nothing from any consumer.
// ---------------------------------------------------------------------------

/** The package names that belong to consumers, never to the engine. */
async function consumerPackageNames() {
  const rootManifest = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8'));
  const names = new Set();
  // The workspace root is not a consumer here — it publishes nothing and holds
  // no composition root — but the package must not import it either, so its
  // name stays in the forbidden set rather than being special-cased out.
  if (rootManifest.name) names.add(rootManifest.name);
  // Include the standalone examples as well as the in-workspace fixture.
  for (const directory of ['packages', 'examples']) {
    const base = join(REPO_ROOT, directory);
    for (const entry of await readdir(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifestPath = join(base, entry.name, 'package.json');
      if (!existsSync(manifestPath)) continue;
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      if (manifest.name && manifest.name !== '@maquinista-dev/manifold') names.add(manifest.name);
    }
  }
  return names;
}

/** Every module specifier a source file imports or re-exports. */
function moduleSpecifiers(source) {
  const specifiers = [];
  const patterns = [
    /\bfrom\s*['"]([^'"]+)['"]/g, // import … from '…' / export … from '…'
    /\bimport\s*['"]([^'"]+)['"]/g, // side-effect import '…'
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g, // dynamic import('…')
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g, // require('…'), for completeness
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) specifiers.push(match[1]);
  }
  return specifiers;
}

async function checkEngineBoundary(findings) {
  const consumers = await consumerPackageNames();
  const scanDirs = [
    { subdir: 'src', pattern: /\.(ts|mts|cts|js|mjs|cjs|astro)$/ },
    { subdir: 'themes', pattern: /\.(ts|mts|cts|js|mjs|cjs|astro|css)$/ },
  ];

  for (const { subdir, pattern } of scanDirs) {
    const dirAbs = join(ENGINE_PKG, subdir);
    if (!existsSync(dirAbs)) continue;
    const files = (await walk(dirAbs)).filter((f) => pattern.test(f));

    for (const relPath of files) {
      const absPath = join(dirAbs, relPath);
      const source = await readFile(absPath, 'utf8');
      const where = `packages/engine/${subdir}/${relPath}`;
      if (relPath.endsWith('.css')) {
        const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
        const urls = [];
        for (const match of withoutComments.matchAll(/url\(\s*(?:'([^']*)'|"([^"]*)"|([^)'"\s]+))\s*\)/gi)) {
          urls.push(match[1] ?? match[2] ?? match[3] ?? '');
        }
        for (const match of withoutComments.matchAll(/@import\s+(?:url\(\s*)?(?:'([^']*)'|"([^"]*)")/gi)) {
          urls.push(match[1] ?? match[2] ?? '');
        }
        for (const raw of urls) {
          const cleaned = raw.trim();
          if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('#')) continue;
          if (/^(?:https?:)?\/\//i.test(cleaned)) {
            findings.push({
              guideline: 'Engine boundary',
              where,
              detail: `CSS references remote URL "${cleaned}" — packaged themes must self-host all assets`,
            });
            continue;
          }
          if (cleaned.startsWith('.')) {
            const resolved = resolve(dirname(absPath), cleaned.replace(/[?#][\s\S]*$/, ''));
            if (resolved !== ENGINE_PKG && !resolved.startsWith(ENGINE_PKG + sep)) {
              findings.push({
                guideline: 'Engine boundary',
                where,
                detail: `CSS asset reference "${cleaned}" resolves outside the engine package — the engine must import no file from any consumer`,
              });
            }
          }
        }
        continue;
      }

      const scanText = relPath.endsWith('.astro')
        ? [
            /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)?.[1] ?? '',
            ...[...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]),
          ].join('\n')
        : source;
      const scriptSrcSpecifiers = relPath.endsWith('.astro')
        ? [...source.matchAll(/<script\b[^>]*\bsrc\s*=\s*['"]([^'"]+)['"]/gi)].map((m) => m[1])
        : [];
      for (const specifier of [...moduleSpecifiers(scanText), ...scriptSrcSpecifiers]) {
        if (specifier.startsWith('.')) {
          // A relative import must resolve inside the engine package.
          const resolved = resolve(dirname(absPath), specifier);
          if (resolved !== ENGINE_PKG && !resolved.startsWith(ENGINE_PKG + sep)) {
            findings.push({
              guideline: 'Engine boundary',
              where,
              detail: `relative import "${specifier}" resolves outside the engine package — the engine must import no file from any consumer`,
            });
          }
          continue;
        }
        // A bare specifier must not name a consumer package.
        for (const name of consumers) {
          if (specifier === name || specifier.startsWith(name + '/')) {
            findings.push({
              guideline: 'Engine boundary',
              where,
              detail: `imports consumer package "${specifier}" — the engine must depend on no consumer`,
            });
          }
        }
      }
    }
  }

  // The manifest states the same boundary: no consumer among the engine's deps.
  const engineManifest = JSON.parse(await readFile(join(ENGINE_PKG, 'package.json'), 'utf8'));
  const declared = { ...engineManifest.dependencies, ...engineManifest.devDependencies, ...engineManifest.peerDependencies };
  for (const name of consumers) {
    if (Object.hasOwn(declared, name)) {
      findings.push({
        guideline: 'Engine boundary',
        where: 'packages/engine/package.json',
        detail: `declares a dependency on consumer package "${name}" — the engine depends on no consumer`,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Phase 2 — the engine's contract checks pass over each consumer's build.
// ---------------------------------------------------------------------------

/**
 * Read a consumer's posts once: the draft slugs, and the published posts with
 * the source extension each declares. The glob loader's id is the path relative
 * to the posts base, minus the extension, slashes preserved.
 */
async function scanPosts(postsDir) {
  const absPostsDir = join(REPO_ROOT, postsDir);
  const drafts = [];
  const published = [];
  if (!existsSync(absPostsDir)) return { drafts, published };
  for (const relPath of await walk(absPostsDir)) {
    const ext = /\.(md|mdx)$/.exec(relPath)?.[0];
    if (!ext) continue;
    const slug = relPath.slice(0, -ext.length);
    const raw = await readFile(join(absPostsDir, relPath), 'utf8');
    const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw);
    let frontmatter = {};
    if (match) {
      try {
        frontmatter = parseYaml(match[1]) ?? {};
      } catch {
        frontmatter = {};
      }
    }
    if (frontmatter.draft === true) drafts.push(slug);
    else published.push({ slug, ext });
  }
  return { drafts, published };
}

/**
 * Findings for the per-post surfaces a consumer's published content requires but
 * the build did not emit: an HTML page and an extension-correct raw source for
 * every published post. Pure over its inputs, so the self-test can prove it fires.
 *
 * `publishedSurfaces` names the fixed machine surfaces; these are the *dynamic*
 * ones, one HTML page and one raw file per published post. Without this the whole
 * post-route family — `[...slug].astro`, `[...slug].md.ts`, `[...slug].mdx.ts` —
 * could disappear and Phase 2 would stay green over an artifact that no longer
 * publishes any post, which is exactly the "second consumer no longer builds the
 * reusable surfaces" regression this harness exists to catch.
 */
function missingPostSurfaces(published, presentFiles, where) {
  const present = new Set(presentFiles);
  const findings = [];
  for (const { slug, ext } of published) {
    const html = `posts/${slug}/index.html`;
    const raw = `posts/${slug}${ext}`;
    if (!present.has(html)) {
      findings.push({
        guideline: 'Published surfaces',
        where,
        detail: `published post "${slug}" has no HTML page at ${html} — the build stopped emitting per-post pages`,
      });
    }
    if (!present.has(raw)) {
      findings.push({
        guideline: 'Published surfaces',
        where,
        detail: `published post "${slug}" has no verbatim ${ext} source at ${raw} — the build stopped emitting raw source`,
      });
    }
  }
  return findings;
}

/**
 * Build a consumer and run the Phase 2 checks over that build. With no
 * `options`, the root build into the consumer's own `dist/`, type-checked too.
 * Phase 3 passes `{ env, outDir }` to build for a prefix in a separate
 * temporary directory and preserve the root `dist/`.
 */
async function checkConsumer(consumer, findings, { env = {}, outDir } = {}) {
  const { SITE } = await import(pathToFileURL(join(REPO_ROOT, consumer.consts)).href);
  const licence = { name: SITE.contentLicense.name, deed: SITE.contentLicense.url };
  const { drafts, published } = await scanPosts(consumer.posts);

  // Always build so the harness verifies the current working tree rather than
  // a possibly-stale dist/.
  const absDist = outDir ?? join(REPO_ROOT, consumer.dist);
  const distLabel = outDir ? `${consumer.dist} (${Object.values(env).join(', ')})` : consumer.dist;
  if (!consumer.build) {
    throw new Error(`${consumer.name}: no build command, so the harness has no artifact it can vouch for.`);
  }
  const buildArgs = outDir ? [...consumer.build.slice(1), '--outDir', outDir] : consumer.build.slice(1);
  execFileSync(consumer.build[0], buildArgs, { cwd: REPO_ROOT, stdio: 'pipe', env: { ...process.env, ...env } });
  let buildNote = 'built';
  // Type-check the consumer's use of the engine, so its *typed* consumption is a
  // regression gate and not only its runtime build. A type error throws here.
  // The types do not depend on the prefix, so a prefixed build is not re-checked.
  if (consumer.check && !outDir) {
    execFileSync(consumer.check[0], consumer.check.slice(1), { cwd: REPO_ROOT, stdio: 'pipe' });
    buildNote += ' + checked';
  }

  const before = findings.length;
  const files = await walk(absDist);

  // The declaration itself must exist and be a non-empty array (fail closed on
  // an absent/malformed one), and every fixed surface it names must be built.
  const declared = await declaredSurfaces(consumer.manifest);
  findings.push(...declarationFindings(declared, consumer.manifest));
  findings.push(
    ...missingSurfaces(Array.isArray(declared) ? declared : [], files, `${distLabel} (publishedSurfaces)`),
  );
  // and every published post must have its HTML page and verbatim raw source —
  // the dynamic surfaces the fixed declaration does not name.
  findings.push(...missingPostSurfaces(published, files, `${distLabel} (per-post surfaces)`));

  // The content licence must be granted by a repository file, not only echoed by
  // SITE onto the surfaces — that would prove repetition of the claim, not the
  // grant. Reading the grant and requiring it to state the same licence closes
  // the loop between what the site claims and what the repository actually gives.
  const grantPath = join(REPO_ROOT, consumer.licenseContent);
  if (!existsSync(grantPath)) {
    findings.push({
      guideline: 'Openness',
      where: consumer.licenseContent,
      detail: `${consumer.name} publishes under ${licence.name} but the repository has no such grant file — the claim is echoed, not granted`,
    });
  } else {
    findings.push(
      ...textStatesLicence(
        await readFile(grantPath, 'utf8'),
        consumer.licenseContent,
        licence,
        'a consumer’s content-licence grant must actually offer the licence its pages claim, not merely repeat it',
      ),
    );
  }

  for (const relPath of files) {
    const page = `${distLabel}/${relPath}`;
    // A draft leaks by existing at all — check every emitted file's name.
    findings.push(...draftFileEmitted(relPath, drafts));

    const abs = join(absDist, relPath);
    if (relPath.endsWith('.html')) {
      const html = await readFile(abs, 'utf8');
      const text = htmlToText(html);
      findings.push(...pageStatesLicence({ markup: html, text }, page, licence));
      // Over the raw markup, not only the visible text: a draft that leaked as a
      // link would hide its slug in an `href` the text strip removes.
      findings.push(...draftLeaks(html, page, drafts));
    } else if (relPath === 'llms.txt' || relPath === 'llms-full.txt') {
      const text = await readFile(abs, 'utf8');
      findings.push(
        ...textStatesLicence(text, page, licence, 'a text surface that leaves the site carries the terms with it'),
      );
      findings.push(...draftLeaks(text, page, drafts));
    } else if (relPath === 'rss.xml') {
      const xml = await readFile(abs, 'utf8');
      findings.push(...feedStatesLicence(xml, page, licence));
      findings.push(...draftLeaks(xml, page, drafts));
    } else if (relPath.endsWith('.xml')) {
      const xml = await readFile(abs, 'utf8');
      findings.push(...draftLeaks(xml, page, drafts));
    }
  }

  return {
    licence,
    drafts,
    origin: SITE.site,
    title: SITE.title,
    files: files.length,
    buildNote,
    findingCount: findings.length - before,
  };
}

// ---------------------------------------------------------------------------
// Phase 3 — the same consumer under a site prefix.
// ---------------------------------------------------------------------------

/** The machine surfaces the prefix scan reads: every text and XML file the build writes. */
const surfacesOf = (files) => [...files.keys()].filter((p) => /\.(txt|xml)$/.test(p)).sort();

/**
 * Build a mutated copy of a consumer for the prefix, outside the repository,
 * and return the build. The copy borrows the repository's installed
 * dependencies through a symlink to the fixture's own `node_modules`, and runs Astro directly, because the
 * consumer's `prebuild` hook names the repository root by relative path.
 */
async function buildMutatedCopy(consumer, env, { file, from, to }) {
  const workRoot = await mkdtemp(join(tmpdir(), 'manifold-prefix-control-'));
  try {
    const copy = join(workRoot, basename(consumer.root));
    const skip = new Set(['node_modules', 'dist', '.astro']);
    await cp(join(REPO_ROOT, consumer.root), copy, {
      recursive: true,
      filter: (path) => !skip.has(basename(path)) && !basename(path).startsWith('.manifold-consumer-prefix-'),
    });
    const modules = join(REPO_ROOT, consumer.root, 'node_modules');
    await symlink(modules, join(copy, 'node_modules'), 'dir');
    const target = join(copy, file);
    const text = await readFile(target, 'utf8');
    if (!text.includes(from)) throw new Error(`control precondition: ${consumer.root}/${file} does not contain ${JSON.stringify(from)}`);
    await writeFile(target, text.replace(from, to));
    const astro = join(modules, 'astro', 'bin', 'astro.mjs');
    execFileSync(process.execPath, [astro, 'build'], { cwd: copy, stdio: 'pipe', env: { ...process.env, ...env } });
    return await readBuild(join(copy, 'dist'));
  } finally {
    await rm(workRoot, { recursive: true, force: true });
  }
}

/**
 * Phase 3 for one consumer: the prefixed build passes the Phase 2 checks, lays
 * out dist/ as the root build does, and keeps every same-origin URL under the
 * prefix; and the controls each make the scan fail, for the stated reason.
 * Returns the lines to print.
 */
async function checkConsumerPrefixed(consumer, findings, rootSummary) {
  const lines = [];
  const env = { [consumer.prefixVariable]: PREFIX };
  // Astro renames assets from the fixture's .astro directory into outDir.
  // Keep both on the checkout filesystem when CI mounts it separately from /tmp.
  const workRoot = await mkdtemp(join(REPO_ROOT, consumer.root, '.manifold-consumer-prefix-'));
  try {
    const outDir = join(workRoot, 'dist');
    const summary = await checkConsumer(consumer, findings, { env, outDir });
    lines.push(
      `${summary.findingCount === 0 ? '✓' : '✗'} ${consumer.name} at ${PREFIX}: ${summary.files} files, ` +
        `the Phase 2 checks over the prefixed build, ${summary.findingCount} finding(s)`,
    );

    const [root, prefixed] = await Promise.all([readBuild(join(REPO_ROOT, consumer.dist)), readBuild(outDir)]);
    const where = `${consumer.dist} (${consumer.prefixVariable}=${PREFIX})`;
    const layout = layoutFindings(root, prefixed, PREFIX);
    findings.push(...layout.map((detail) => ({ guideline: 'Site prefix', where, detail })));
    lines.push(
      layout.length === 0
        ? `✓ the same ${prefixed.size} files as the root build, no ${PREFIX.slice(1)}/ directory`
        : `✗ ${layout.length} layout difference(s) from the root build`,
    );
    const scanOptions = (files) => ({ origin: rootSummary.origin, base: PREFIX, surfaces: surfacesOf(files), feedAlternate: consumer.feedAlternate });
    const scan = prefixedBuildFindings(prefixed, scanOptions(prefixed));
    findings.push(...scan.findings.map((detail) => ({ guideline: 'Site prefix', where, detail })));
    lines.push(
      scan.findings.length === 0
        ? `✓ ${scan.urls} same-origin URLs on ${scan.pages} pages and ${surfacesOf(prefixed).length} surfaces, all under ${PREFIX}`
        : `✗ ${scan.findings.length} URL(s) outside ${PREFIX}`,
    );

    // The controls. Each must make the scan report the break it introduces.
    const control = (label, scanned, expect) => {
      const caught = scanned.filter((f) => expect.test(f));
      lines.push(`${caught.length > 0 ? '✓' : '✗'} control — ${label}: ${caught.length > 0 ? `reported (${caught[0]})` : 'NOT reported'}`);
      if (caught.length === 0) {
        findings.push({ guideline: 'Site prefix', where, detail: `control "${label}" was not reported by the prefix scan (expected ${expect}); it reported ${JSON.stringify(scanned)}` });
      }
    };
    const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const outside = `outside the site prefix "${escape(PREFIX)}"`;

    // A template href written without the prefix, in a mutated copy.
    const { unprefixedHref } = consumer;
    const mutated = await buildMutatedCopy(consumer, env, unprefixedHref).catch((error) => {
      throw new Error(`control build failed (${unprefixedHref.file}): ${error?.stderr ?? error}`);
    });
    control(
      `${unprefixedHref.file}: ${unprefixedHref.from} written as ${unprefixedHref.to}`,
      prefixedBuildFindings(mutated, scanOptions(mutated)).findings,
      new RegExp(`: href "/" resolves to "/", ${outside}$`),
    );

    // Surface URLs built without the join helper, simulated in the built text.
    const home = `${rootSummary.origin}${PREFIX}/`;
    const bare = `${rootSummary.origin}/`;
    const post = 'posts/the-lowest-tide/index.html';
    for (const [file, from, to] of [
      ['rss.xml', `<link>${home}`, `<link>${bare}`],
      ['rss.xml', `<guid isPermaLink="true">${home}`, `<guid isPermaLink="true">${bare}`],
      ['llms.txt', `](${home}`, `](${bare}`],
      ['llms-full.txt', home, bare],
      ['robots.txt', `Sitemap: ${home}`, `Sitemap: ${bare}`],
      ['robots.txt', `Allow: ${PREFIX}/`, 'Allow: /'],
      ['sitemap-0.xml', `<loc>${home}`, `<loc>${bare}`],
      [post, `<link rel="canonical" href="${home}`, `<link rel="canonical" href="${bare}`],
      [post, `type="application/rss+xml" title="${rootSummary.title}" href="${home}`, `type="application/rss+xml" title="${rootSummary.title}" href="${bare}`],
      [post, `"url":"${home}`, `"url":"${bare}`],
      // Forms a regex reader misses: an entity-encoded href, and
      // inline CSS — tidepool inlines every stylesheet into a <style> element.
      [post, '</body>', '<a href="&sol;outside&sol;">x</a></body>'],
      [post, '</body>', '<div style="background-image:url(/outside.png)"></div></body>'],
      [post, '</body>', '<style>.x{background:url(/outside.png)}</style></body>'],
      [post, '</body>', '<div style="background-image:u\\72l(/outside.png)"></div></body>'],
      [post, '</body>', '<div style="background-image:image-set(url(/outside.png) 1x)"></div></body>'],
    ]) {
      control(
        from === '</body>' ? `${file}: ${JSON.stringify(to.replace('</body>', ''))} injected` : `${file}: ${JSON.stringify(from)} written without the prefix`,
        prefixedBuildFindings(patchedBuild(prefixed, file, from, to), scanOptions(prefixed)).findings,
        new RegExp(`^${escape(file)}: .*(${outside}|is not an absolute URL under the site prefix)`),
      );
    }
  } finally {
    await rm(workRoot, { recursive: true, force: true });
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Run.
// ---------------------------------------------------------------------------

/**
 * Prove the harness's own surface enforcement catches its violation, the same
 * standard the site's checkers meet through the fixtures. A missing declared
 * surface must produce exactly one finding naming it; a fully-built set must
 * produce none. If this regresses, the harness fails here rather than passing a
 * consumer that quietly stopped building a surface it owes.
 */
function selfTest() {
  const missing = missingSurfaces(['rss.xml', 'llms.txt'], ['llms.txt', 'index.html'], 'self-test');
  if (missing.length !== 1 || !missing[0].detail.includes('rss.xml')) {
    throw new Error('self-test: missingSurfaces did not flag an absent declared surface');
  }
  const complete = missingSurfaces(['rss.xml', 'llms.txt'], ['rss.xml', 'llms.txt', 'index.html'], 'self-test');
  if (complete.length !== 0) {
    throw new Error('self-test: missingSurfaces flagged a fully-built surface set');
  }

  // The dynamic per-post surfaces: a published post whose HTML page and raw
  // source both vanished must produce two findings; a fully-built post, none.
  const post = [{ slug: 'a-note', ext: '.mdx' }];
  const gone = missingPostSurfaces(post, ['index.html', 'rss.xml'], 'self-test');
  if (gone.length !== 2) {
    throw new Error('self-test: missingPostSurfaces did not flag an absent post HTML page and raw source');
  }
  const built = missingPostSurfaces(post, ['posts/a-note/index.html', 'posts/a-note.mdx'], 'self-test');
  if (built.length !== 0) {
    throw new Error('self-test: missingPostSurfaces flagged a fully-built post');
  }

  // An absent, empty, or malformed publishedSurfaces declaration must fail
  // closed; a real one must pass. This is the omission regression.
  for (const absent of [undefined, [], 'rss.xml', {}]) {
    if (declarationFindings(absent, 'self-test').length !== 1) {
      throw new Error(`self-test: declarationFindings did not reject ${JSON.stringify(absent)}`);
    }
  }
  if (declarationFindings(['rss.xml'], 'self-test').length !== 0) {
    throw new Error('self-test: declarationFindings flagged a valid declaration');
  }

}

async function main() {
  const findings = [];

  process.stdout.write('Phase 0 — self-test (the harness catches its own violation)\n');
  selfTest();
  process.stdout.write('  ✓ fixed- and per-post surface enforcement fire on a missing surface and pass on a complete set\n\n');

  process.stdout.write('Phase 1 — the package imports nothing from any consumer\n');
  await checkEngineBoundary(findings);
  const boundaryFindings = findings.length;
  process.stdout.write(
    boundaryFindings === 0
      ? '  ✓ package source and manifest reference no consumer\n\n'
      : `  ✗ ${boundaryFindings} boundary violation(s)\n\n`,
  );

  process.stdout.write('Phase 2 — package contract checks over each consumer build\n');
  const summaries = [];
  for (const consumer of CONSUMERS) {
    // The root pass is the domain root whatever the caller's environment holds.
    delete process.env[consumer.prefixVariable];
    const summary = await checkConsumer(consumer, findings);
    summaries.push(summary);
    process.stdout.write(
      `  ${summary.findingCount === 0 ? '✓' : '✗'} ${consumer.name}: ` +
        `${summary.files} files, licence ${summary.licence.name}, ` +
        `${summary.drafts.length} draft(s) [${summary.drafts.join(', ') || 'none'}], ` +
        `${summary.buildNote}, ${summary.findingCount} finding(s)\n`,
    );
  }
  process.stdout.write('\n');

  process.stdout.write(`Phase 3 — the same consumers under the site prefix ${PREFIX}\n`);
  for (const [i, consumer] of CONSUMERS.entries()) {
    for (const line of await checkConsumerPrefixed(consumer, findings, summaries[i])) process.stdout.write(`  ${line}\n`);
  }
  process.stdout.write('\n');

  if (findings.length > 0) {
    process.stderr.write(`${findings.length} finding(s):\n`);
    for (const f of findings) {
      process.stderr.write(`  [${f.guideline}] ${f.where}\n      ${f.detail}\n`);
    }
    process.exitCode = 1;
    return;
  }

  const noun = CONSUMERS.length === 1 ? 'consumer builds' : 'consumers build';
  const them = CONSUMERS.length === 1 ? 'it' : 'any of them';
  process.stdout.write(
    `✓ ${CONSUMERS.length} in-repository ${noun} from the published API; ` +
      `the package imports nothing from ${them}, and every package contract check passes over ` +
      `${CONSUMERS.length === 1 ? 'its build' : 'their builds'}.\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`check:consumers failed: ${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
