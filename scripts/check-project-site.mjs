/**
 * The packed-package consumer proof.
 *
 * Packs manifold, then builds `examples/project-site` as an ordinary external
 * consumer would: copied to a temporary directory outside this repository,
 * installed against the tarball and the public registry only, then
 * the pnpm lock and installed exports, `astro check`, `astro build` and the site's own conformance
 * script. Once per presentation variant, each in its own copy. Then:
 *
 *   - the two builds are compared: content, URLs, metadata and machine-surface
 *     bytes agree; HTML and CSS differ (scripts/lib/compare-builds.mjs);
 *   - negative controls prove the checks fail in the direction that matters —
 *     a variant that rewords authored text fails conformance and the
 *     comparison, a dependency the consumer does not declare is not found, a
 *     subpath the artifact does not export does not resolve, and a broken
 *     navigation reference fails the build or the conformance check;
 *   - the mathematics is typeset, not merely parsed: the
 *     site's `pnpm run verify` (`manifold verify` / `@maquinista-dev/manifold/tools`)
 *     requires every listed formula as KaTeX HTML plus MathML, a local KaTeX
 *     stylesheet and fonts, no client script, text that stays text, and the
 *     authored TeX in the machine surfaces; it passes in both variants, and
 *     six controls must fail it — the typesetter removed, a formula removed,
 *     the stylesheet import removed, a font file deleted, invalid TeX, and the
 *     default processor route;
 *   - the diagrams are static local images: the site's
 *     `pnpm run verify` (`manifold verify` / `@maquinista-dev/manifold/tools`) requires
 *     every listed diagram as an <img> with its alt, caption and description,
 *     an inert local SVG, the registry text fallback in /llms-full.txt, and a
 *     generated SVG that still matches diagrams/provenance.json; twelve
 *     controls must fail it — a second diagram removed, a Mermaid code block
 *     left unrendered, the SVG inlined, alt text dropped in one variant, a
 *     Typst figure source or the figure theme changed without figures:build, a
 *     script injected into a built Typst figure, a script, a
 *     namespace-qualified script, a single-quoted external link or a
 *     comment-split @import injected into a built SVG, and a built SVG
 *     deleted;
 *   - the Typst figures are built offline from declared inputs only
 *     (scripts/lib/figure-acceptance.mjs): bootstrap
 *     installs the locked binary; two builds in fresh copies with every fetch
 *     refused must be byte-identical, equal the committed outputs and
 *     provenance, and pass the unchanged scanner; each figure must meet the
 *     flattener's visual-equivalence contract (0 changed pixels for fletcher,
 *     cetz-plot and cetz, at most 2.5 % for diagraph, with the label,
 *     geometry and clipping controls), and the three mutation controls must
 *     fail; a missing binary, a wrong checksum, a missing vendored package
 *     (also compiled past the input check, to prove the download is refused),
 *     an invalid source, and a theme or font changed without a rebuild must
 *     each fail precisely and leave no changed output;
 *   - the local images go through Astro's asset pipeline:
 *     the site's `pnpm run verify` (`manifold verify` / `@maquinista-dev/manifold/tools`)
 *     requires every listed Markdown image and Figure, in order, from its
 *     listed file, with its alt text (or declared decorative), its caption, a
 *     width and height in the file's ratio, and every src and srcset candidate
 *     emitted; ten controls must fail the build or the check — alt text left
 *     out of a Markdown image, a reference to a file that does not exist, a
 *     Figure without alt text, a Figure without its caption, the Figure's
 *     registry text fallback removed, the ledger Figure using its caption as
 *     alt text, the harbor Figure inlining an SVG, a built image deleted, and
 *     one srcset candidate deleted while the src stays, and one srcset
 *     candidate swapped for another emitted image while the src stays.
 *
 *   - the prefix chain holds end to end: each variant is
 *     built again for the site prefix `/kestrel` in its own copy, and its own
 *     `pnpm run verify` runs under the same prefix — the engine's reference
 *     checks, with every `related:` entry forwarded with its source page
 *     (`from`), must report nothing. The prefixed `dist/` must lay out as the
 *     root one (scripts/lib/site-prefix.mjs: the same files, build assets
 *     matched by name without their content hash, no prefix directory), every
 *     same-origin URL in its pages, stylesheets and machine surfaces must stay
 *     under the prefix, and the two prefixed variants must still agree on
 *     content. Controls: control B strips `from` and requires the engine's
 *     needs-a-source-page finding; a template href written without the prefix
 *     and each surface URL written without the join helper (patched into the
 *     built text) must fail the scan; control A rewrites the quick-start
 *     page's relative `related:` entry to `../../../outside/`, asserts from
 *     the page's own built URL that it resolves outside the prefix before the
 *     engine runs, and requires the engine's "names a path outside the site
 *     prefix" finding by its text. At the root the same entry resolves inside
 *     the site, so the root pass requires the ordinary missing-target finding
 *     instead, and no prefix finding.
 *
 * Run from the repository root: `pnpm run check:project-site`. `--keep` leaves
 * the temporary directory in place and prints its path.
 *
 * The mechanics live in scripts/lib/packed-consumer.mjs, which is the
 * interface to reuse; this file is only the project-site policy.
 */

import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareVariantBuilds, readBuild } from './lib/compare-builds.mjs';
import { figureAcceptance } from './lib/figure-acceptance.mjs';
import { editPackedManifest, makeWorkRoot, packManifold, runConsumerSteps, runPackedConsumer } from './lib/packed-consumer.mjs';
import { insidePrefix, layoutFindings, patchedBuild, prefixedBuildFindings } from './lib/site-prefix.mjs';

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const FIXTURE = join(REPO_ROOT, 'examples', 'project-site');
const VARIANTS = ['harbor', 'ledger'];

const build = (variant) => ({ name: 'build', command: ['pnpm', 'run', 'build'], env: { PROJECT_SITE_VARIANT: variant } });
const STEPS = (variant) => [
  { name: 'check', command: ['pnpm', 'run', 'check'] },
  build(variant),
  { name: 'verify', command: ['pnpm', 'run', 'verify'] },
];

/**
 * The prefixed pass: each variant built again for a site
 * prefix, in its own copy, and verified under the same prefix. The fixture reads
 * the prefix from PROJECT_SITE_BASE (src/site.ts); the runner's `base` option
 * gives every step of the copy, controls included, the same value. `astro
 * check` is not repeated: the types do not depend on the prefix. The root pass
 * deletes the variable from this process first, so it is the domain root
 * whatever the caller's environment holds.
 */
const ORIGIN = 'https://kestrel.example';
const PREFIX = '/kestrel';
const PREFIXED = { variable: 'PROJECT_SITE_BASE', value: PREFIX };
const VERIFY = { name: 'verify', command: ['pnpm', 'run', 'verify'] };
const PREFIXED_STEPS = (variant) => [build(variant), VERIFY];
/** The machine surfaces the scan reads: every text and XML file the build writes. */
const surfacesOf = (files) => [...files.keys()].filter((p) => /\.(txt|xml)$/.test(p)).sort();
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const out = (line = '') => process.stdout.write(`${line}\n`);
const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;
const tail = (text, n = 4000) => (text.length > n ? `…${text.slice(-n)}` : text);

function report(label, result) {
  out(`  ${result.failed ? '✗' : '✓'} ${label}: ${result.steps.map((s) => `${s.name} ${s.ok ? seconds(s.ms) : 'FAILED'}`).join(', ')}`);
}

/**
 * A negative control passes when its run fails at one of the expected steps
 * with output matching `expect` — failing for the right reason, not merely
 * failing.
 */
function control(label, result, { steps, expect }) {
  const { failed } = result;
  if (failed && steps.includes(failed.name) && expect.test(failed.output)) {
    out(`  ✓ ${label}: failed at "${failed.name}" as required`);
    return [];
  }
  const what = failed
    ? `failed at "${failed.name}", expected one of ${steps.join('/')} matching ${expect}:\n${tail(failed.output, 1500)}`
    : 'passed — the control did not detect the break';
  out(`  ✗ ${label}: ${what.split('\n')[0]}`);
  return [`${label}: ${what}`];
}

async function edit(path, from, to) {
  const text = await readFile(path, 'utf8');
  if (!text.includes(from)) throw new Error(`${path}: control edit target ${JSON.stringify(from)} not found`);
  await writeFile(path, text.replace(from, to));
  return () => writeFile(path, text);
}

/**
 * Create a temporary mutated copy of a packaged theme component in the
 * consumer's `src/` (never touching hard-linked files inside `node_modules/`)
 * and swap `src/manifold.<variant>.ts` to import it until restored.
 */
async function overrideThemeComponent(dir, variant, component, from, to) {
  const themeDir = join(dir, 'node_modules', '@maquinista-dev', 'manifold', 'themes', variant);
  const controlDir = join(dir, 'src', `_control-${variant}-${component}`);
  await mkdir(controlDir, { recursive: true });
  let source = await readFile(join(themeDir, `${component}.astro`), 'utf8');
  if (!source.includes(from)) {
    throw new Error(`${themeDir}/${component}.astro: control edit target ${JSON.stringify(from)} not found`);
  }
  source = source
    .replace(from, to)
    .replaceAll("'../Head.astro'", "'@maquinista-dev/manifold/themes/Head.astro'")
    .replaceAll("'./theme.css'", `'@maquinista-dev/manifold/themes/${variant}/theme.css'`);
  // Copy any local sibling `.astro` partials (e.g. NavTree.astro / TocList.astro) beside the override.
  for (const name of await readdir(themeDir)) {
    if (name.endsWith('.astro') && name !== `${component}.astro`) {
      await cp(join(themeDir, name), join(controlDir, name));
    }
  }
  await writeFile(join(controlDir, `${component}.astro`), source);
  const entryPath = join(dir, 'src', `manifold.${variant}.ts`);
  const restoreEntry = await edit(
    entryPath,
    `'@maquinista-dev/manifold/themes/${variant}/${component}.astro'`,
    `'./_control-${variant}-${component}/${component}.astro'`,
  );
  return async () => {
    await restoreEntry();
    await rm(controlDir, { recursive: true, force: true });
  };
}

async function main() {
  const keep = process.argv.includes('--keep');
  delete process.env[PREFIXED.variable];
  const started = Date.now();
  const workRoot = await makeWorkRoot('manifold-project-site-');
  const findings = [];
  try {
    out('Packing manifold');
    const artifact = await packManifold({ repoRoot: REPO_ROOT, destination: join(workRoot, 'pack') });
    out(`  ✓ ${artifact.name}@${artifact.version} → ${artifact.tarball}\n`);

    // The Typst figures (#34), against the real compiler: bootstrap, two
    // hermetic offline builds, the visual-equivalence contract and the
    // failure controls (scripts/lib/figure-acceptance.mjs). First, because
    // bootstrap installs the binary every copy below then carries.
    out('Figures — the Typst recipe against the real compiler, offline');
    findings.push(...(await figureAcceptance({ fixture: FIXTURE, repoRoot: REPO_ROOT, workRoot, out })));
    if (findings.length > 0) return finish(findings, started, workRoot, keep);
    out('');

    out(`Variants — each installed from the tarball in its own copy outside the repository, at the root and at ${PREFIX}`);
    const prefixedName = (variant) => `${variant}${PREFIX.replaceAll('/', '-')}`;
    const [runs, prefixedRuns] = await Promise.all([
      Promise.all(
        VARIANTS.map((variant) =>
          runPackedConsumer({ source: FIXTURE, artifact, repoRoot: REPO_ROOT, workRoot, name: variant, steps: STEPS(variant) }),
        ),
      ),
      Promise.all(
        VARIANTS.map((variant) =>
          runPackedConsumer({
            source: FIXTURE,
            artifact,
            repoRoot: REPO_ROOT,
            workRoot,
            name: prefixedName(variant),
            steps: PREFIXED_STEPS(variant),
            base: PREFIXED,
          }),
        ),
      ),
    ]);
    for (const [label, result] of [...VARIANTS.map((v, i) => [v, runs[i]]), ...VARIANTS.map((v, i) => [`${v} at ${PREFIX}`, prefixedRuns[i]])]) {
      report(label, result);
      if (result.failed) {
        findings.push(`${label}: ${result.failed.name} failed:\n${tail(result.failed.output)}`);
      } else {
        const { subpaths, lockResolved } = result.resolution;
        const conformance = result.steps.find((s) => s.name === 'verify')?.output.match(/^conformance: .*$/m)?.[0];
        out(`      manifold from ${lockResolved}; ${Object.keys(subpaths).length} subpaths resolve inside the installed artifact`);
        if (conformance) out(`      ${conformance}, 0 findings`);
      }
    }
    if (findings.length > 0) return finish(findings, started, workRoot, keep);

    out('\nComparing the variant builds — content agrees, presentation differs');
    const [a, b] = await Promise.all(runs.map((r) => readBuild(join(r.dir, 'dist'))));
    const differences = compareVariantBuilds(a, b, VARIANTS);
    findings.push(...differences);
    const pages = [...a.keys()].filter((p) => p.endsWith('.html')).length;
    const surfaces = [...a.keys()].filter((p) => !p.endsWith('.html') && !p.startsWith('_astro/')).length;
    out(
      differences.length === 0
        ? `  ✓ ${pages} pages: same URLs, metadata, heading ids and content/navigation link targets, different HTML; ${surfaces} machine files byte-identical; CSS differs`
        : `  ✗ ${differences.length} difference(s)`,
    );

    // The prefixed pass (#31). The same fixture, built for PREFIX, must lay out
    // dist/ exactly as the root build does (the host mounts dist/ at the
    // prefix), and every same-origin URL a browser or crawler would follow
    // must stay under the prefix. Its own `pnpm run verify` already passed
    // under the prefix above: the engine's reference checks, the canonical
    // links and every forwarded `related:` entry, resolved with `from`.
    out(`\nPrefixed pass — the same builds for the site prefix ${PREFIX}, which the host mounts dist/ at`);
    const prefixedBuilds = await Promise.all(prefixedRuns.map((r) => readBuild(join(r.dir, 'dist'))));
    for (const [i, variant] of VARIANTS.entries()) {
      const layout = layoutFindings([a, b][i], prefixedBuilds[i], PREFIX);
      const scan = prefixedBuildFindings(prefixedBuilds[i], { origin: ORIGIN, base: PREFIX, surfaces: surfacesOf(prefixedBuilds[i]) });
      findings.push(...layout.map((f) => `${variant} at ${PREFIX}: ${f}`), ...scan.findings.map((f) => `${variant} at ${PREFIX}: ${f}`));
      out(
        layout.length === 0
          ? `  ✓ ${variant}: the same ${prefixedBuilds[i].size} files as the root build, no ${PREFIX.slice(1)}/ directory`
          : `  ✗ ${variant}: ${layout.length} layout difference(s) from the root build`,
      );
      out(
        scan.findings.length === 0
          ? `  ✓ ${variant}: ${scan.urls} same-origin URLs on ${scan.pages} pages and ${surfacesOf(prefixedBuilds[i]).length} surfaces, all under ${PREFIX}`
          : `  ✗ ${variant}: ${scan.findings.length} URL(s) outside ${PREFIX}`,
      );
    }
    const prefixedDifferences = compareVariantBuilds(...prefixedBuilds, VARIANTS.map((v) => `${v} at ${PREFIX}`));
    findings.push(...prefixedDifferences);
    out(
      prefixedDifferences.length === 0
        ? `  ✓ the prefixed variants agree on content and differ in design, as at the root`
        : `  ✗ ${prefixedDifferences.length} difference(s) between the prefixed variants`,
    );

    out('\nNegative controls — each must fail, for the stated reason');
    // The in-repository consumer has the package the standalone copy must
    // be unable to borrow after it removes its dependency.
    if (!existsSync(join(REPO_ROOT, 'examples/tidepool/node_modules/@astrojs/mdx'))) {
      throw new Error('control precondition: Tidepool must have its declared @astrojs/mdx installed');
    }
    // A variant that rewords authored text must fail twice over: its own
    // conformance check (the source's component props are not rendered) and
    // the cross-variant comparison (the authored region's text differs).
    {
      const [harborRun, ledgerRun] = runs;
      const restore = await overrideThemeComponent(ledgerRun.dir, 'ledger', 'Note', '{note}', 'Kestrel deletes the newest snapshot first.');
      findings.push(
        ...control(
          `${VARIANTS[1]}: a Note that renders other words than the author wrote (conformance)`,
          await runConsumerSteps(ledgerRun.dir, [build(VARIANTS[1]), { name: 'verify', command: ['pnpm', 'run', 'verify'] }], { repoRoot: REPO_ROOT }),
          { steps: ['verify'], expect: /<Note note="…"> text is not rendered/ },
        ),
      );
      const reworded = compareVariantBuilds(await readBuild(join(harborRun.dir, 'dist')), await readBuild(join(ledgerRun.dir, 'dist')), VARIANTS);
      const caught = reworded.some((f) => /configuring\/index\.html: authored content differs/.test(f));
      out(`  ${caught ? '✓' : '✗'} ${VARIANTS[1]}: the same reworded Note (cross-variant comparison): ${caught ? 'reported as required' : 'NOT reported'}`);
      if (!caught) findings.push(`reworded-Note control: compareVariantBuilds did not report it: ${JSON.stringify(reworded)}`);
      await restore();
    }

    // Reference controls reuse each variant's installed copy: edit, rebuild,
    // expect failure, restore. Both variants, because each owns its build.
    for (const [i, variant] of VARIANTS.entries()) {
      const dir = runs[i].dir;
      let restore = await edit(join(dir, 'src', 'navigation.ts'), "id: 'reference/commands'", "id: 'reference/command'");
      findings.push(
        ...control(`${variant}: navigation names a document that does not exist`, await runConsumerSteps(dir, [build(variant)], { repoRoot: REPO_ROOT }), {
          steps: ['build'],
          expect: /references unknown document "manual\/reference\/command"/,
        }),
      );
      await restore();
      const download = join(dir, 'public', 'downloads', 'kestrel.example.toml');
      const bytes = await readFile(download);
      await rm(download);
      findings.push(
        ...control(
          `${variant}: navigation links a download the build no longer emits`,
          await runConsumerSteps(dir, [build(variant), { name: 'verify', command: ['pnpm', 'run', 'verify'] }], { repoRoot: REPO_ROOT }),
          { steps: ['verify'], expect: /navigation › Examples › Sample kestrel\.toml/ },
        ),
      );
      await writeFile(download, bytes);
    }

    // Site prefix (#31). The scan and the engine must each catch a break of
    // the prefix chain, for the stated reason.
    {
      const [variant, dir, rootDir] = [VARIANTS[0], prefixedRuns[0].dir, runs[0].dir];
      const prefixed = { repoRoot: REPO_ROOT, base: PREFIXED };
      const label = (text) => `${variant} at ${PREFIX}: ${text}`;
      const scanFor = (files) => prefixedBuildFindings(files, { origin: ORIGIN, base: PREFIX, surfaces: surfacesOf(files) }).findings;
      const scanControl = (text, scanned, expect) => {
        const caught = scanned.filter((f) => expect.test(f));
        out(`  ${caught.length > 0 ? '✓' : '✗'} ${label(text)}: ${caught.length > 0 ? `reported as required (${caught[0]})` : 'NOT reported'}`);
        if (caught.length === 0) findings.push(`${label(text)}: the prefix scan did not report it (expected ${expect}); it reported ${JSON.stringify(scanned)}`);
      };

      // Control B first, while the prefixed build is still clean: the
      // reference handoff without its source page. The engine must report the
      // relative entry as needing one, never resolve it against nothing.
      const quickStart = join('src', 'content', 'guides', 'quick-start.md');
      const relative = '../../manual/getting-started/installing/';
      let restore = await edit(join(dir, 'manifold.verify.ts'), '        from: entry.document,\n', '');
      findings.push(
        ...control(label('control B — related entries forwarded without their source page (`from` stripped)'), await runConsumerSteps(dir, [VERIFY], prefixed), {
          steps: ['verify'],
          expect: new RegExp(`guides/quick-start related: link "${escapeRegExp(relative)}" is relative and needs a source page \\(\`from\`\\)`),
        }),
      );
      await restore();

      // An unprefixed template href: the pager link written without themeSiteHref.
      // The engine is not given the pager, so the scan over dist/ must catch it.
      restore = await overrideThemeComponent(dir, 'harbor', 'DocumentLayout', '<a href={href(page.previous.href)}>', '<a href={page.previous.href}>');
      const unprefixed = await runConsumerSteps(dir, [build(variant)], prefixed);
      await restore();
      if (unprefixed.failed) throw new Error(`control build failed (unprefixed pager href):\n${tail(unprefixed.failed.output)}`);
      scanControl(
        'a template href written without the prefix (the pager link without siteHref)',
        scanFor(await readBuild(join(dir, 'dist'))),
        new RegExp(`: href "/(?!${escapeRegExp(PREFIX.slice(1))}/)[^"]*" resolves to "[^"]*", outside the site prefix "${escapeRegExp(PREFIX)}"$`),
      );

      // Surface URLs built without the join helper, simulated by patching the
      // built text of the clean prefixed build: one break per surface.
      const host = `${ORIGIN}${PREFIX}/`;
      const fontSheet = [...prefixedBuilds[0].keys()].find((p) => p.endsWith('.css') && prefixedBuilds[0].get(p).includes(`url(${PREFIX}/_astro/KaTeX_`));
      if (!fontSheet) throw new Error(`control precondition: no stylesheet in the prefixed harbor build names a KaTeX font under ${PREFIX}/_astro/`);
      for (const [file, from, to] of [
        [fontSheet, `url(${PREFIX}/_astro/`, 'url(/_astro/'],
        ['llms.txt', `](${host}`, `](${ORIGIN}/`],
        ['llms-full.txt', `](${host}`, `](${ORIGIN}/`],
        ['robots.txt', `Sitemap: ${host}`, `Sitemap: ${ORIGIN}/`],
        ['robots.txt', `Allow: ${PREFIX}/`, 'Allow: /'],
        ['sitemap-index.xml', `<loc>${host}`, `<loc>${ORIGIN}/`],
        ['sitemap-0.xml', `<loc>${host}`, `<loc>${ORIGIN}/`],
        ['guides/quick-start/index.html', `<link rel="canonical" href="${host}`, `<link rel="canonical" href="${ORIGIN}/`],
        ['guides/quick-start/index.html', `"url":"${host}`, `"url":"${ORIGIN}/`],
        // Forms a regex reader misses: an entity-encoded href, and inline CSS.
        ['guides/quick-start/index.html', '</body>', '<a href="&sol;outside&sol;">x</a></body>'],
        ['guides/quick-start/index.html', '</body>', '<div style="background-image:url(/outside.png)"></div></body>'],
        ['guides/quick-start/index.html', '</body>', '<style>.x{background:url(/outside.png)}</style></body>'],
        ['guides/quick-start/index.html', '</body>', '<div style="background-image:u\\72l(/outside.png)"></div></body>'],
        ['guides/quick-start/index.html', '</body>', '<div style="background-image:image-set(url(/outside.png) 1x)"></div></body>'],
      ]) {
        scanControl(
          from === '</body>' ? `${file}: ${JSON.stringify(to.replace('</body>', ''))} injected` : `${file}: ${JSON.stringify(from)} written without the prefix`,
          scanFor(patchedBuild(prefixedBuilds[0], file, from, to)),
          new RegExp(`^${escapeRegExp(file)}: .*outside the site prefix "${escapeRegExp(PREFIX)}"$|^${escapeRegExp(file)}: canonical .*is not an absolute URL under the site prefix`),
        );
      }

      // Control A: the same `related:` entry rewritten to climb out of the
      // prefix. The guard runs before the engine: from the page's own prefixed
      // URL, read from the build, the escape must resolve outside PREFIX — so a
      // fixture refactor that changes the document depth fails here instead of
      // letting an ordinary missing-target finding satisfy the control.
      const escape = '../../../outside/';
      restore = await edit(join(dir, quickStart), `  - ${relative}\n`, `  - ${escape}\n`);
      const escaped = await runConsumerSteps(dir, [build(variant)], prefixed);
      if (escaped.failed) throw new Error(`control build failed (control A):\n${tail(escaped.failed.output)}`);
      const quickStartPage = await readFile(join(dir, 'dist', 'guides', 'quick-start', 'index.html'), 'utf8');
      const sourceUrl = /<link rel="canonical" href="([^"]+)">/.exec(quickStartPage)?.[1];
      if (!sourceUrl) throw new Error('control precondition: the prefixed quick-start page states no canonical URL');
      if (!quickStartPage.includes(`href="${escape}"`)) throw new Error(`control precondition: the quick-start page does not render the related entry "${escape}" as a link`);
      const resolved = new URL(escape, sourceUrl).pathname;
      if (insidePrefix(resolved, PREFIX)) {
        throw new Error(`control precondition: "${escape}" from ${sourceUrl} resolves to "${resolved}", inside ${PREFIX}; the document depth changed, so control A would not test prefix containment`);
      }
      out(`  ✓ ${label(`control A guard: from ${sourceUrl}, "${escape}" resolves to "${resolved}", outside ${PREFIX}`)}`);
      findings.push(
        ...control(label('control A — the related entry rewritten to climb out of the prefix'), await runConsumerSteps(dir, [VERIFY], prefixed), {
          steps: ['verify'],
          expect: new RegExp(
            `guides/quick-start related: link "${escapeRegExp(escape)}" \\(resolved to "${escapeRegExp(resolved)}"\\) names a path outside the site prefix "${escapeRegExp(PREFIX)}"`,
          ),
        }),
      );
      await restore();

      // At the root the same escape resolves to /outside/, which is inside the
      // site: the root pass covers it with the ordinary missing-target finding,
      // and must not report a prefix violation there.
      restore = await edit(join(rootDir, quickStart), `  - ${relative}\n`, `  - ${escape}\n`);
      const atRoot = await runConsumerSteps(rootDir, [build(variant), VERIFY], { repoRoot: REPO_ROOT });
      await restore();
      findings.push(
        ...control(`${variant}: control A at the root — the same escape is an ordinary missing target (every path is inside the root prefix)`, atRoot, {
          steps: ['verify'],
          expect: new RegExp(`guides/quick-start related: link "${escapeRegExp(escape)}" \\(resolved to "/outside/"\\) names nothing in the build output`),
        }),
      );
      if (atRoot.failed?.output.includes('outside the site prefix')) {
        findings.push(`${variant}: control A at the root reported a prefix violation, but at the root every path is inside the prefix:\n${tail(atRoot.failed.output, 1500)}`);
      }
    }

    // Mathematics (#23). Each control breaks one link of the recipe in the
    // harbor copy and requires the site's own `pnpm run verify` — the check a
    // consumer runs — to fail for that reason, or the build to stop. Restored
    // afterwards; the last rebuild leaves the copy as it was.
    {
      const variant = VARIANTS[0];
      const dir = runs[0].dir;
      const verify = { name: 'verify', command: ['pnpm', 'run', 'verify'] };
      const mathControl = async (label, file, from, to, expect, steps = [build(variant), verify], failAt = ['verify']) => {
        const restore = await edit(join(dir, file), from, to);
        findings.push(...control(`${variant}: ${label}`, await runConsumerSteps(dir, steps, { repoRoot: REPO_ROOT }), { steps: failAt, expect }));
        await restore();
      };
      await mathControl(
        'rehype-katex removed from the processor (parsed, not typeset)',
        'astro.config.mjs',
        '      math: { unified, remarkMath, rehypeKatex },\n      documentStylesheets: [\'katex/dist/katex.min.css\'],\n    }),\n  ],\n});',
        '      documentStylesheets: [\'katex/dist/katex.min.css\'],\n    }),\n  ],\n  markdown: { processor: unified({ remarkPlugins: [remarkMath], rehypePlugins: [] }) },\n});',
        /\(instances\)\] manual\/reference\/storage: \d+ formula\(s\) left as untypeset language-math/,
      );
      await mathControl(
        'a display formula deleted from the source (expected output absent)',
        join('src', 'content', 'manual', 'reference', 'storage.mdx'),
        '$$\nS = k \\times s\n$$\n',
        '',
        /\(instances\)\] manual\/reference\/storage: expected formula is not typeset \(in this order\): \$\$S = k \\times s\$\$/,
      );
      await mathControl(
        'the KaTeX stylesheet import removed',
        'astro.config.mjs',
        "documentStylesheets: ['katex/dist/katex.min.css'],",
        'documentStylesheets: [],',
        /\(stylesheet\)\] manual\/reference\/storage: no local stylesheet with KaTeX rules is linked/,
      );
      await mathControl(
        'invalid TeX in a page (the error policy)',
        join('src', 'content', 'manual', 'reference', 'commands.md'),
        'An escaped pair stays text too',
        'A broken formula, $\\frac{1}{$, and an escaped pair stays text too',
        /\(errors\)\] manual\/reference\/commands: invalid TeX was published as a katex-error: \\frac\{1\}\{/,
      );
      // The default (satteri) route: braces in an MDX formula are read as an
      // expression, so the build stops — the louder of the two failures the
      // manual describes.
      await mathControl(
        'the math pipeline removed (the default satteri route)',
        'astro.config.mjs',
        '      math: { unified, remarkMath, rehypeKatex },\n',
        '',
        /storage\.mdx/,
        [build(variant)],
        ['build'],
      );
      // A font is a build output, so this one deletes it from a fresh build.
      const rebuilt = await runConsumerSteps(dir, [build(variant)], { repoRoot: REPO_ROOT });
      if (rebuilt.failed) throw new Error(`rebuilding ${variant} after the math controls failed:\n${tail(rebuilt.failed.output)}`);
      const assets = join(dir, 'dist', '_astro');
      const font = (await readdir(assets)).find((name) => /^KaTeX_Main-Regular\..*\.woff2$/.test(name));
      if (!font) throw new Error(`control precondition: ${variant} emitted no KaTeX_Main-Regular woff2 file to delete`);
      await rm(join(assets, font));
      findings.push(
        ...control(`${variant}: a KaTeX font file missing from the build`, await runConsumerSteps(dir, [verify], { repoRoot: REPO_ROOT }), {
          steps: ['verify'],
          expect: new RegExp(`\\(fonts\\)\\] manual/reference/storage: font /_astro/${font.replaceAll('.', '\\.')} was not emitted`),
        }),
      );
    }

    // Diagrams (#24). Each control breaks one link of the recipe and requires
    // the site's own `pnpm run verify` to fail for that reason. The first three
    // change the source and rebuild; the alt control runs in ledger, because
    // the cross-variant comparison reads visible text and an alt attribute is
    // not visible — each variant's own check must catch it. The last eight need
    // no rebuild: they change a committed input or a built file, verify, and
    // put it back.
    {
      const [variant, dir] = [VARIANTS[0], runs[0].dir];
      const verify = { name: 'verify', command: ['pnpm', 'run', 'verify'] };
      const diagramControl = async (label, runDir, runVariant, file, from, to, expect, steps = [build(runVariant), verify]) => {
        const restore = await edit(join(runDir, file), from, to);
        findings.push(...control(`${runVariant}: ${label}`, await runConsumerSteps(runDir, steps, { repoRoot: REPO_ROOT }), { steps: ['verify'], expect }));
        await restore();
      };
      const chapter = join('src', 'content', 'manual', 'getting-started', 'configuring.mdx');
      const flowTag = /<Diagram src="\/diagrams\/backup-flow\.svg"[^\n]*\/>/.exec(await readFile(join(dir, chapter), 'utf8'))?.[0];
      if (!flowTag) throw new Error('control precondition: configuring.mdx has no backup-flow <Diagram>');
      await diagramControl(
        'the second diagram on a page removed (one render must not hide a missing second)',
        dir, variant, chapter, flowTag, '',
        /\(instances\)\] manual\/getting-started\/configuring: expected diagram is not on the page as an image \(in this order\): \/diagrams\/backup-flow\.svg/,
      );
      await diagramControl(
        'the diagram left as a Mermaid code block (never rendered)',
        dir, variant, chapter, flowTag, '```mermaid\nflowchart TD\n  schedule([Schedule]) --> job[Run the job]\n```',
        /\(unrendered\)\] manual\/getting-started\/configuring: 1 Mermaid code block\(s\) published as code/,
      );
      {
        const restore = await overrideThemeComponent(
          dir,
          'harbor',
          'Diagram',
          '<img src={themeSiteHref(base, src, Astro.site?.origin)} alt={alt} aria-describedby={describedBy} loading="lazy" decoding="async" />',
          '<Fragment set:html={(await import(\'node:fs\')).readFileSync(`public${src}`, \'utf8\')} />',
        );
        findings.push(
          ...control(
            `${variant}: the Diagram component inlines the SVG instead of an <img>`,
            await runConsumerSteps(dir, [build(variant), verify], { repoRoot: REPO_ROOT }),
            { steps: ['verify'], expect: /\(inline\)\] manual\/getting-started\/configuring: 5 inline <svg> element\(s\) in authored content/ },
          ),
        );
        await restore();
      }
      {
        const restore = await overrideThemeComponent(
          runs[1].dir,
          'ledger',
          'Diagram',
          '<img src={themeSiteHref(base, src, Astro.site?.origin)} alt={alt} aria-describedby={describedBy} />',
          '<img src={themeSiteHref(base, src, Astro.site?.origin)} aria-describedby={describedBy} />',
        );
        findings.push(
          ...control(
            `${VARIANTS[1]}: the ledger Diagram drops the alt text (invisible to the cross-variant comparison)`,
            await runConsumerSteps(runs[1].dir, [build(VARIANTS[1]), verify], { repoRoot: REPO_ROOT }),
            { steps: ['verify'], expect: /\(accessibility\)\] manual\/getting-started\/configuring: \/diagrams\/retention-window\.svg has no alt text/ },
          ),
        );
        await restore();
      }
      const rebuilt = await runConsumerSteps(dir, [build(variant)], { repoRoot: REPO_ROOT });
      if (rebuilt.failed) throw new Error(`rebuilding ${variant} after the diagram controls failed:\n${tail(rebuilt.failed.output)}`);
      await diagramControl(
        'a script injected into a built diagram',
        dir, variant, join('dist', 'diagrams', 'retention-window.svg'), '</svg>', '<script>alert(1)</script></svg>',
        /\(assets\)\] manual\/getting-started\/configuring: \/diagrams\/retention-window\.svg contains <script>/, [verify],
      );
      await diagramControl(
        'a namespace-qualified SVG script injected into a built diagram',
        dir, variant, join('dist', 'diagrams', 'retention-window.svg'), '</svg>', '<s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script></svg>',
        /\(assets\)\] manual\/getting-started\/configuring: \/diagrams\/retention-window\.svg contains <s:script>/, [verify],
      );
      await diagramControl(
        'a single-quoted external link injected into a built diagram',
        dir, variant, join('dist', 'diagrams', 'retention-window.svg'), '</svg>', "<a href='https://elsewhere.invalid/'><text>x</text></a></svg>",
        /\(assets\)\] manual\/getting-started\/configuring: \/diagrams\/retention-window\.svg has href="https:\/\/elsewhere\.invalid\/"/, [verify],
      );
      await diagramControl(
        'an @import split by an XML comment inside a built diagram\'s <style>',
        dir, variant, join('dist', 'diagrams', 'retention-window.svg'), '</svg>', '<style>@im<!-- split -->port "https://svg-review.invalid/probe.css";</style></svg>',
        /\(assets\)\] manual\/getting-started\/configuring: \/diagrams\/retention-window\.svg has markup inside <style>/, [verify],
      );
      // Typst figures (#34): a changed source or theme without figures:build
      // is stale provenance in the site's own verify, not only in figures:check.
      await diagramControl(
        'a Typst figure source edited without figures:build (stale provenance)',
        dir, variant, join('figures', 'job-states.typ'), 'failed -> idle [label=\\"next run\\"]', 'failed -> idle [label=\\"retry\\"]',
        /\(provenance\)\] job-states: source figures\/job-states\.typ changed since the figures were built \(stale provenance\)/, [verify],
      );
      await diagramControl(
        'the figure theme changed without figures:build (stale provenance)',
        dir, variant, join('figures', 'theme.typ'), 'accent: rgb("#1d4ed8")', 'accent: rgb("#0000ff")',
        /\(provenance\)\] figures\/theme\.typ: the theme changed since the figures were built \(stale provenance\)/, [verify],
      );
      await diagramControl(
        'a script injected into a built Typst figure',
        dir, variant, join('dist', 'diagrams', 'job-states.svg'), '</svg>\n', '<script>alert(1)</script></svg>\n',
        /\(assets\)\] manual\/getting-started\/configuring: \/diagrams\/job-states\.svg contains <script>/, [verify],
      );
      await diagramControl(
        'a tampered canonical copy-code script on a diagram page',
        dir, variant, join('dist', 'manual', 'getting-started', 'configuring', 'index.html'), 'aria-label", "Copy code"', 'aria-label", "Copy hack"',
        /\(scripts\)\] manual\/getting-started\/configuring: runs a client script, but diagrams are static images:/, [verify],
      );
      const asset = join(dir, 'dist', 'diagrams', 'backup-flow.svg');
      const bytes = await readFile(asset);
      await rm(asset);
      findings.push(
        ...control(`${variant}: a generated diagram missing from the build`, await runConsumerSteps(dir, [verify], { repoRoot: REPO_ROOT }), {
          steps: ['verify'],
          expect: /\(assets\)\] manual\/getting-started\/configuring: \/diagrams\/backup-flow\.svg was not emitted/,
        }),
      );
      await writeFile(asset, bytes);
    }

    // Images (#25). Each control breaks one link of the recipe. The first seven
    // change a project file and rebuild. A Markdown image's alt text left out
    // must fail the check: the HTML alone cannot tell it from a decorative
    // image, so the site's IMAGES list decides. A missing file, a Figure
    // without alt text or caption, and a Figure without a text fallback must
    // stop the build. The ledger control is invisible to the cross-variant
    // comparison (an alt attribute is not visible text), so ledger's own check
    // must catch it. The last two delete a built file and only verify.
    {
      const [variant, dir] = [VARIANTS[0], runs[0].dir];
      const verify = { name: 'verify', command: ['pnpm', 'run', 'verify'] };
      const imageControl = async (label, runDir, runVariant, file, from, to, expect, steps = [build(runVariant), verify], failAt = ['verify']) => {
        const restore = await edit(join(runDir, file), from, to);
        findings.push(...control(`${runVariant}: ${label}`, await runConsumerSteps(runDir, steps, { repoRoot: REPO_ROOT }), { steps: failAt, expect }));
        await restore();
      };
      const installing = join('src', 'content', 'manual', 'getting-started', 'installing.md');
      const storage = join('src', 'content', 'manual', 'reference', 'storage.mdx');
      const doctor = '](./images/doctor-output.png)';
      const doctorAlt = /!\[([^\]]+)\]\(\.\/images\/doctor-output\.png\)/.exec(await readFile(join(dir, installing), 'utf8'))?.[1];
      if (!doctorAlt) throw new Error('control precondition: installing.md has no doctor-output.png image with alt text');
      await imageControl(
        'alt text left out of a Markdown image (alt="" without a decorative declaration)',
        dir, variant, installing, `![${doctorAlt}${doctor}`, `![${doctor}`,
        /\(accessibility\)\] manual\/getting-started\/installing: markdown \.\/images\/doctor-output\.png has empty alt text but is not declared decorative/,
      );
      await imageControl(
        'a Markdown image that names a file that does not exist',
        dir, variant, installing, doctor, '](./images/doctor-output-missing.png)',
        /ImageNotFound[\s\S]*doctor-output-missing\.png/, [build(variant)], ['build'],
      );
      const chartFigure = /<Figure src=\{usageChart\}[^\n]*\/>/.exec(await readFile(join(dir, storage), 'utf8'))?.[0];
      if (!chartFigure) throw new Error('control precondition: storage.mdx has no usage-chart <Figure>');
      await imageControl(
        'a Figure without alt text',
        dir, variant, storage, chartFigure, chartFigure.replace(/ alt="[^"]*"/, ''),
        /<Figure> needs non-empty alt/, [build(variant)], ['build'],
      );
      await imageControl(
        'a Figure without its caption',
        dir, variant, storage, chartFigure, chartFigure.replace(/ caption="[^"]*"/, ''),
        /<Figure> needs non-empty caption/, [build(variant)], ['build'],
      );
      const components = await readFile(join(dir, 'src', 'lib', 'components.ts'), 'utf8');
      const registryEntry = /\n  Figure: \{[\s\S]*?\n  \},/.exec(components)?.[0];
      if (!registryEntry) throw new Error('control precondition: src/lib/components.ts has no Figure entry');
      await imageControl(
        'the Figure\'s text fallback removed from the component registry',
        dir, variant, join('src', 'lib', 'components.ts'), registryEntry, '',
        /uses <Figure> but it is not registered in the component registry/, [build(variant)], ['build'],
      );
      {
        const restore = await overrideThemeComponent(
          runs[1].dir,
          'ledger',
          'Figure',
          '<Image src={src} alt={alt} />',
          '<Image src={src} alt={caption} />',
        );
        findings.push(
          ...control(
            `${VARIANTS[1]}: the ledger Figure uses its caption as alt text (invisible to the cross-variant comparison)`,
            await runConsumerSteps(runs[1].dir, [build(VARIANTS[1]), verify], { repoRoot: REPO_ROOT }),
            { steps: ['verify'], expect: /\(accessibility\)\] manual\/reference\/storage: figure \.\/images\/usage-chart\.png alt is "Space needed for a 2 GB source, by keep"/ },
          ),
        );
        await restore();
      }
      {
        const restore = await overrideThemeComponent(
          dir,
          'harbor',
          'Figure',
          "---\n\n<figure class=\"hb-figure\" data-component=\"Figure\">\n  <Image src={src} alt={alt} widths={widths} sizes={widths ? '(max-width: 48rem) 100vw, 46rem' : undefined} />",
          "const Inline = src as any;\n---\n\n<figure class=\"hb-figure\" data-component=\"Figure\">\n  {src.format === 'svg' ? <Inline /> : <Image src={src} alt={alt} widths={widths} sizes={widths ? '(max-width: 48rem) 100vw, 46rem' : undefined} />}",
        );
        findings.push(
          ...control(
            `${variant}: the harbor Figure renders an imported SVG as a component (inline markup, not an <img>)`,
            await runConsumerSteps(dir, [build(variant), verify], { repoRoot: REPO_ROOT }),
            { steps: ['verify'], expect: /\(instances\)\] manual\/reference\/storage: expected figure \.\.\/getting-started\/images\/snapshot-layout\.svg is not on the page/ },
          ),
        );
        await restore();
      }
      const rebuilt = await runConsumerSteps(dir, [build(variant)], { repoRoot: REPO_ROOT });
      if (rebuilt.failed) throw new Error(`rebuilding ${variant} after the image controls failed:\n${tail(rebuilt.failed.output)}`);
      const removeBuilt = async (label, url, expect) => {
        const file = join(dir, 'dist', url.replace(/^\//, ''));
        const bytes = await readFile(file);
        await rm(file);
        findings.push(...control(`${variant}: ${label}`, await runConsumerSteps(dir, [verify], { repoRoot: REPO_ROOT }), { steps: ['verify'], expect }));
        await writeFile(file, bytes);
      };
      const installingPage = await readFile(join(dir, 'dist', 'manual', 'getting-started', 'installing', 'index.html'), 'utf8');
      const doctorUrl = /<img\b[^>]*\bsrc="(\/_astro\/doctor-output\.[^"]+)"/.exec(installingPage)?.[1];
      if (!doctorUrl) throw new Error('control precondition: the installing page has no built doctor-output image');
      await removeBuilt('a built image deleted', doctorUrl, new RegExp(`\\(assets\\)\\] manual/getting-started/installing: ${doctorUrl.replaceAll('.', '\\.')} was not emitted`));
      const chartImg = /<img\b[^>]*\bsrc="(\/_astro\/usage-chart\.[^"]+)"[^>]*\bsrcset="([^"]+)"/.exec(await readFile(join(dir, 'dist', 'manual', 'reference', 'storage', 'index.html'), 'utf8'));
      const candidate = chartImg?.[2].split(',').map((c) => c.trim().split(/\s+/)[0]).find((url) => url !== chartImg[1]);
      if (!candidate) throw new Error('control precondition: harbor\'s usage-chart figure has no srcset candidate other than its src');
      await removeBuilt(
        'a srcset candidate deleted while the src stays (src alone is not enough)',
        candidate,
        new RegExp(`\\(assets\\)\\] manual/reference/storage: ${candidate.replaceAll('.', '\\.')} was not emitted`),
      );
      // A candidate that exists but is another image: the src stays right, so
      // only a check that binds every candidate to its source catches it.
      const storagePage = join(dir, 'dist', 'manual', 'reference', 'storage', 'index.html');
      const before = await readFile(storagePage, 'utf8');
      await writeFile(storagePage, before.replace(`${candidate} `, `${doctorUrl} `));
      findings.push(
        ...control(`${variant}: a srcset candidate swapped for another emitted image while the src stays`, await runConsumerSteps(dir, [verify], { repoRoot: REPO_ROOT }), {
          steps: ['verify'],
          expect: new RegExp(`\\(instances\\)\\] manual/reference/storage: figure \\./images/usage-chart\\.png srcset candidate ${doctorUrl.replaceAll('.', '\\.')} is not emitted from`),
        }),
      );
      await writeFile(storagePage, before);
    }

    // The two manifest controls also reuse the installed copies, one per
    // variant, and run last because they leave the copy changed. Each edits
    // package.json and runs an incremental `pnpm install` — a prune, or one
    // swapped tarball — rather than paying for a cold install (~50s in CI).
    const reinstall = { name: 'reinstall', command: ['pnpm', 'install', '--no-frozen-lockfile'] };
    const verify = { name: 'verify', command: ['pnpm', 'run', 'verify'] };
    const setDependency = async (dir, name, spec) => {
      const path = join(dir, 'package.json');
      const manifest = JSON.parse(await readFile(path, 'utf8'));
      if (spec === undefined) delete manifest.dependencies[name];
      else manifest.dependencies[name] = spec;
      await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
    };
    const withoutAstro = await editPackedManifest(artifact, (manifest) => delete manifest.exports['./astro'], workRoot);
    await setDependency(runs[0].dir, '@astrojs/mdx', undefined);
    await setDependency(runs[1].dir, artifact.name, `file:${withoutAstro.tarball}`);
    const [undeclared, unexported] = await Promise.all([
      runConsumerSteps(runs[0].dir, [reinstall, { name: 'check', command: ['pnpm', 'run', 'check'] }, build(VARIANTS[0])], { repoRoot: REPO_ROOT }),
      runConsumerSteps(runs[1].dir, [reinstall, build(VARIANTS[1]), verify], { repoRoot: REPO_ROOT }),
    ]);
    findings.push(
      ...control(`${VARIANTS[0]}: undeclared dependency (@astrojs/mdx removed; the workspace has it)`, undeclared, {
        steps: ['check', 'build'],
        expect: /@astrojs\/mdx/,
      }),
      ...control(`${VARIANTS[1]}: missing export (./astro removed from the packed manifest)`, unexported, {
        steps: ['build', 'verify'],
        expect: /ERR_PACKAGE_PATH_NOT_EXPORTED|Package subpath '\.\/astro' is not defined|"\.\/astro" is not exported/,
      }),
    );
  } finally {
    // finish() prints the verdict; cleanup happens here whatever happened.
    if (!keep) await rm(workRoot, { recursive: true, force: true });
  }
  return finish(findings, started, workRoot, keep);
}

function finish(findings, started, workRoot, keep) {
  out(`\nTotal ${seconds(Date.now() - started)}${keep ? `; kept ${workRoot}` : ''}`);
  if (findings.length > 0) {
    process.stderr.write(`\n${findings.length} finding(s):\n${findings.map((f) => `  - ${f}`).join('\n')}\n`);
    process.exitCode = 1;
    return;
  }
  out('✓ examples/project-site builds from the packed artifact alone, in two variants that agree on content and differ in design.');
}

main().catch((error) => {
  process.stderr.write(`check:project-site failed: ${error?.stack ?? error}\n`);
  process.exitCode = 1;
});
