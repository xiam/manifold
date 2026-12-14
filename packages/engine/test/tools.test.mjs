import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmod, cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  buildDocumentCatalog,
  buildNavigation,
  documentSchema,
  normalizeDocument,
} from '@maquinista-dev/manifold/content';
import { diagramDescriptionId, figureWords, themeSiteHref } from '@maquinista-dev/manifold/themes';
import {
  PACKAGED_NORMALIZER_ID,
  THEME,
  TYPST_FLAGS,
  OFFLINE_PROXY,
  astroEntryId,
  authoredRegions,
  diagramFindings,
  flattenSvg,
  imageFindings,
  loadMarkdownCollections,
  mathFindings,
  packagedNormalizerBytes,
  packagedNormalizerPath,
  platformKey,
  sha256,
  svgAssetFindings,
  treeDigest,
  typstProvenanceFindings,
  verifyDocumentSite,
} from '@maquinista-dev/manifold/tools';

const PKG_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI_PATH = join(PKG_ROOT, 'dist', 'cli.js');

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGP4z8DAwMAAAhIB/x8w7sYAAAAASUVORK5CYII=',
  'base64',
);

const CLEAN_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40" width="100" height="40"><rect width="100" height="40" fill="#fff"/></svg>\n';

function runCli(args, cwd) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], { cwd, encoding: 'utf8' });
}

test('five core subpaths stay strictly I/O-free and never import tools', async () => {
  for (const name of ['content.ts', 'metadata.ts', 'render.ts', 'surfaces.ts', 'verify.ts']) {
    const source = await readFile(join(PKG_ROOT, 'src', name), 'utf8');
    assert.doesNotMatch(source, /from\s+['"]node:(?:fs|child_process|os)['"]/, `${name} must not perform filesystem/process I/O`);
    assert.doesNotMatch(source, /from\s+['"]\.\/tools(?:\.js|\/)/, `${name} must not import ./tools`);
  }
});

test('dist/cli.js imports only Node built-ins at top level', async () => {
  const source = await readFile(CLI_PATH, 'utf8');
  assert.ok(source.startsWith('#!/usr/bin/env node\n'), 'dist/cli.js must keep executable shebang');
  const staticImports = [...source.matchAll(/^\s*import\b[^;]*\bfrom\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]);
  assert.ok(staticImports.length > 0, 'expected Node built-in imports');
  for (const specifier of staticImports) {
    assert.ok(specifier.startsWith('node:'), `dist/cli.js top-level import "${specifier}" must be a node:* built-in`);
  }
});

test('shared @maquinista-dev/manifold/themes helpers work and fail closed', () => {
  assert.equal(themeSiteHref('/kestrel', '/guides/start/'), '/kestrel/guides/start/');
  assert.equal(themeSiteHref('/kestrel', '/kestrel/guides/start/'), '/kestrel/guides/start/');
  assert.equal(themeSiteHref('/kestrel', '/kestrel'), '/kestrel');
  assert.equal(themeSiteHref('/kestrel', '/kestrel-other/'), '/kestrel/kestrel-other/');
  assert.equal(themeSiteHref('/kestrel', '/kestrel/guides/../../head-only/'), '/kestrel/head-only/');
  assert.equal(themeSiteHref('/kestrel', '/archive/../../head-only/'), '/kestrel/head-only/');
  assert.equal(themeSiteHref('/kestrel', '/archive/%2e%2e/%2e%2e/head-only/?a=1#top'), '/kestrel/head-only/?a=1#top');
  assert.equal(themeSiteHref('/kestrel', '\\archive\\..\\..\\head-only\\'), '/kestrel/head-only/');
  assert.equal(themeSiteHref('/kestrel', ' /archive/../../head-only/ '), '/kestrel/head-only/');
  assert.equal(themeSiteHref('/kestrel', '/guides/..//reference/'), '/kestrel//reference/');
  assert.equal(themeSiteHref('/', '/archive/../../head-only/'), '/archive/../../head-only/');
  assert.equal(themeSiteHref('/', '/guides/..//reference/'), '/guides/..//reference/');
  assert.equal(new URL(themeSiteHref('/', '/guides/..//reference/'), 'https://docs.example/').href, 'https://docs.example//reference/');
  assert.equal(themeSiteHref('/', '/guides/start/'), '/guides/start/');
  assert.equal(themeSiteHref('/kestrel', 'https:/head-only/', 'https://docs.example'), 'https://docs.example/kestrel/head-only/');
  assert.equal(themeSiteHref('/kestrel', 'https://docs.example/kestrel/guides/../../head-only/', 'https://docs.example'), 'https://docs.example/kestrel/head-only/');
  assert.equal(themeSiteHref('/kestrel', 'https://creativecommons.org/licenses/by/4.0/'), 'https://creativecommons.org/licenses/by/4.0/');
  assert.equal(themeSiteHref('/kestrel', 'https://creativecommons.org/licenses/by/4.0/', 'https://docs.example'), 'https://creativecommons.org/licenses/by/4.0/');
  assert.equal(themeSiteHref('/kestrel', 'https://docs.example/guides/start/', 'https://docs.example'), 'https://docs.example/kestrel/guides/start/');
  assert.equal(themeSiteHref('/kestrel', 'https://docs.example/kestrel/guides/start/', 'https://docs.example'), 'https://docs.example/kestrel/guides/start/');
  assert.equal(themeSiteHref('/kestrel', 'https://docs.example/kestrel-other/', 'https://docs.example'), 'https://docs.example/kestrel/kestrel-other/');
  assert.equal(themeSiteHref('/kestrel', '//docs.example/guides/start/', 'https://docs.example'), '//docs.example/kestrel/guides/start/');
  assert.equal(themeSiteHref('/kestrel', '//docs.example//guides/start/', 'https://docs.example'), '//docs.example/kestrel//guides/start/');
  assert.equal(themeSiteHref('/kestrel', ' //docs.example/guides/start/', 'https://docs.example'), '//docs.example/kestrel/guides/start/');
  assert.equal(themeSiteHref('/kestrel', ' https://docs.example//guides/start/', 'https://docs.example'), 'https://docs.example/kestrel//guides/start/');
  assert.equal(themeSiteHref('/kestrel', '//docs.example/kestrel/guides/start/', 'https://docs.example'), '//docs.example/kestrel/guides/start/');
  assert.equal(themeSiteHref('/kestrel', '//cdn.other.example/guides/start/', 'https://docs.example'), '//cdn.other.example/guides/start/');
  assert.equal(themeSiteHref('/', 'https://docs.example/guides/start/', 'https://docs.example'), 'https://docs.example/guides/start/');
  assert.equal(themeSiteHref('/kestrel', '../other/'), '../other/');
  assert.equal(diagramDescriptionId('/diagrams/backup-flow.svg'), 'diagram-backup-flow-description');
  assert.deepEqual(figureWords({ alt: 'Diagram', caption: 'Flow' }), { alt: 'Diagram', caption: 'Flow' });
  assert.throws(() => figureWords({ alt: '', caption: 'Flow' }), /non-empty alt/);
  assert.throws(() => figureWords({ alt: 'Diagram', caption: '  ' }), /non-empty caption/);
});

test('CLI --help, --version, symlink invocation, and unknown command exit codes', async (t) => {
  const help = runCli(['--help'], PKG_ROOT);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /manifold verify/);
  assert.match(help.stdout, /manifold figures/);

  const version = runCli(['--version'], PKG_ROOT);
  assert.equal(version.status, 0);
  assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+$/);

  // Invoked via a symlink (as pnpm creates under node_modules/.bin/manifold).
  const binDir = await mkdtemp(join(tmpdir(), 'manifold-bin-link-'));
  t.after(() => rm(binDir, { recursive: true, force: true }));
  const linkPath = join(binDir, 'manifold');
  await symlink(CLI_PATH, linkPath);
  const viaSymlink = spawnSync(linkPath, ['--version'], { cwd: PKG_ROOT, encoding: 'utf8' });
  assert.equal(viaSymlink.status, 0, viaSymlink.stderr);
  assert.equal(viaSymlink.stdout.trim(), version.stdout.trim());

  const bad = runCli(['unknown-cmd'], PKG_ROOT);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown command/);

  const badFig = runCli(['figures', 'nope'], PKG_ROOT);
  assert.equal(badFig.status, 2);
  assert.match(badFig.stderr, /unknown figures subcommand/);
});

async function writeIsolatedSite(work, { base = '/kestrel', brokenRef = false, omitSurface, stripCanonicalPrefix = false, duplicateAuthored = false, extraBody = '', extraFiles = {} } = {}) {
  await rm(join(work, 'dist'), { recursive: true, force: true });
  await mkdir(join(work, 'src', 'content', 'guides'), { recursive: true });
  await mkdir(join(work, 'dist', 'guide', 'custom-slug'), { recursive: true });
  await writeFile(
    join(work, 'src', 'content', 'guides', 'custom.md'),
    '---\ntitle: Custom Guide\ndescription: A custom routed guide.\ndraft: false\n---\n\nHello guide.\n',
  );
  await writeFile(
    join(work, 'src', 'content', 'guides', 'secret-draft.md'),
    '---\ntitle: Secret Draft\ndescription: Must not ship.\ndraft: true\n---\n\nDraft body.\n',
  );

  const origin = 'https://docs.example.test';
  const prefix = base === '/' ? '' : base;
  const canonicalUrl = `${origin}${stripCanonicalPrefix ? '' : prefix}/guide/custom-slug/`;
  const pageUrl = `${origin}${prefix}/guide/custom-slug/`;
  const article = `<article data-authored-content><h1 id="top">Custom Guide</h1><p>Hello guide.</p>${extraBody}</article>`;
  const html =
    `<!doctype html><html lang="en"><head>` +
    `<link rel="canonical" href="${canonicalUrl}">` +
    `<script type="application/ld+json">{"@type":"TechArticle"}</script>` +
    `</head><body>${article}${duplicateAuthored ? article : ''}</body></html>`;

  await writeFile(join(work, 'dist', 'guide', 'custom-slug', 'index.html'), html);
  await writeFile(join(work, 'dist', 'guide', 'custom-slug.md'), 'Hello guide.\n');
  if (omitSurface !== 'index.html') await writeFile(join(work, 'dist', 'index.html'), '<!doctype html><html><body>Landing</body></html>');
  if (omitSurface !== 'llms.txt') await writeFile(join(work, 'dist', 'llms.txt'), `# Docs\n- [Custom Guide](${pageUrl})\n`);
  if (omitSurface !== 'llms-full.txt') await writeFile(join(work, 'dist', 'llms-full.txt'), `# Docs\n\nHello guide.\n`);
  if (omitSurface !== 'robots.txt') await writeFile(join(work, 'dist', 'robots.txt'), `User-agent: *\nAllow: ${prefix || '/'}\n`);

  for (const [rel, content] of Object.entries(extraFiles)) {
    const dest = join(work, 'dist', rel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, content);
  }

  // Write pure Node-loadable catalog + manifold.verify.mjs importing from the built package.
  const contentUrl = fileURLToPath(new URL('../dist/content.js', import.meta.url));
  await writeFile(
    join(work, 'catalog.mjs'),
    `import { buildDocumentCatalog, buildNavigation, documentSchema, normalizeDocument } from ${JSON.stringify(contentUrl)};
export const COLLECTIONS = ['guides'];
export const schema = documentSchema();
export function buildCatalog(entries) {
  return buildDocumentCatalog({
    site: ${JSON.stringify(origin)},
    base: ${JSON.stringify(base)},
    collections: [{ collection: 'guides', documents: entries.guides.map((e) => normalizeDocument('guides', e)) }],
    resolvePath: (doc) => doc.id === 'custom' ? '/guide/custom-slug/' : \`/guide/\${doc.id}/\`,
    resolveSource: (doc) => ({ path: doc.id === 'custom' ? \`/guide/custom-slug\${doc.sourceFormat}\` : \`/guide/\${doc.id}\${doc.sourceFormat}\`, body: doc.body }),
  });
}
export const buildNavigationTree = (catalog) => buildNavigation(catalog, [{ kind: 'document', collection: 'guides', id: 'custom' }]);
`,
  );

  await writeFile(
    join(work, 'manifold.verify.mjs'),
    `import { COLLECTIONS, schema, buildCatalog, buildNavigationTree } from './catalog.mjs';
export default {
  collections: COLLECTIONS,
  schema,
  buildCatalog,
  buildNavigation: buildNavigationTree,
  components: {},
  fixedSurfaces: ['index.html', 'llms.txt', 'llms-full.txt', 'robots.txt'],
  references: () => ${brokenRef ? `[{ source: 'custom link', from: { collection: 'guides', id: 'custom' }, target: { kind: 'href', href: '${prefix}/guide/does-not-exist/' } }]` : '[]'},
};
`,
  );
}

test('manifold verify CLI: custom catalog path, broken ref, missing surface, missing config, canonical & single-article checks', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'manifold-verify-cli-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  // Missing config fails visibly with exit code 2.
  const noConfig = runCli(['verify', '--root', work], work);
  assert.equal(noConfig.status, 2);
  assert.match(noConfig.stderr, /no verify config found/);

  // Incomplete config fails visibly with exit code 2 naming missing fields.
  await writeFile(join(work, 'bad.verify.mjs'), 'export default { collections: ["guides"] };\n');
  const badConfig = runCli(['verify', '--root', work, '--config', 'bad.verify.mjs'], work);
  assert.equal(badConfig.status, 2);
  assert.match(badConfig.stderr, /missing or invalid required field\(s\)/);
  assert.match(badConfig.stderr, /fixedSurfaces/);

  // Clean build with custom catalog path under /kestrel passes.
  await writeIsolatedSite(work, { base: '/kestrel' });
  const ok = runCli(['verify', '--root', work], work);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /1 published documents, 1 draft\(s\) absent/);

  // Broken structured reference is flagged.
  await writeIsolatedSite(work, { base: '/kestrel', brokenRef: true });
  const broken = runCli(['verify', '--root', work], work);
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /does-not-exist/);

  // Removed enabled machine surface is detected.
  await writeIsolatedSite(work, { base: '/kestrel', omitSurface: 'robots.txt' });
  await rm(join(work, 'dist', 'robots.txt'), { force: true });
  const noRobots = runCli(['verify', '--root', work], work);
  assert.equal(noRobots.status, 1);
  assert.match(noRobots.stderr, /robots\.txt: was not emitted/);

  // Canonical URL with /kestrel prefix stripped fails with Metadata finding.
  await writeIsolatedSite(work, { base: '/kestrel', stripCanonicalPrefix: true });
  const badCanon = runCli(['verify', '--root', work], work);
  assert.equal(badCanon.status, 1);
  assert.match(badCanon.stderr, /\[Metadata\] guides\/custom: page does not state canonical https:\/\/docs\.example\.test\/kestrel\/guide\/custom-slug\//);

  // Duplicated <article data-authored-content> region fails with Content finding.
  await writeIsolatedSite(work, { base: '/kestrel', duplicateAuthored: true });
  const dupArticle = runCli(['verify', '--root', work], work);
  assert.equal(dupArticle.status, 1);
  assert.match(dupArticle.stderr, /\[Content\] guides\/custom: has 2 authored-content regions, expected exactly one/);

  // Commented-out canonical link and JSON-LD must fail; single-quoted valid canonical must pass.
  await writeIsolatedSite(work, { base: '/kestrel' });
  const customPage = join(work, 'dist', 'guide', 'custom-slug', 'index.html');
  const validHtml = await readFile(customPage, 'utf8');
  await writeFile(
    customPage,
    validHtml
      .replace('<link rel="canonical" href="https://docs.example.test/kestrel/guide/custom-slug/">', '<!-- <link rel="canonical" href="https://docs.example.test/kestrel/guide/custom-slug/"> -->')
      .replace('<script type="application/ld+json">{"@type":"TechArticle"}</script>', '<!-- <script type="application/ld+json">{"@type":"TechArticle"}</script> -->'),
  );
  const commentedMeta = runCli(['verify', '--root', work], work);
  assert.equal(commentedMeta.status, 1);
  assert.match(commentedMeta.stderr, /\[Metadata\] guides\/custom: page does not state canonical/);
  assert.match(commentedMeta.stderr, /\[Metadata\] guides\/custom: page has no JSON-LD/);

  await writeFile(
    customPage,
    validHtml.replace(
      '<link rel="canonical" href="https://docs.example.test/kestrel/guide/custom-slug/">',
      "<link rel='canonical' href='https://docs.example.test/kestrel/guide/custom-slug/' />",
    ),
  );
  const singleQuotedCanon = runCli(['verify', '--root', work], work);
  assert.equal(singleQuotedCanon.status, 0, singleQuotedCanon.stderr);

  // Moving canonical, JSON-LD, or <article data-authored-content> inside <template> must fail.
  await writeFile(
    customPage,
    validHtml
      .replace('<link rel="canonical" href="https://docs.example.test/kestrel/guide/custom-slug/">', '<template><link rel="canonical" href="https://docs.example.test/kestrel/guide/custom-slug/"></template>')
      .replace('<script type="application/ld+json">{"@type":"TechArticle"}</script>', '<template><script type="application/ld+json">{"@type":"TechArticle"}</script></template>')
      .replace(/(<article data-authored-content>[\s\S]*?<\/article>)/, '<template>$1</template>'),
  );
  const templateOnly = runCli(['verify', '--root', work], work);
  assert.equal(templateOnly.status, 1);
  assert.match(templateOnly.stderr, /\[Metadata\] guides\/custom: page does not state canonical/);
  assert.match(templateOnly.stderr, /\[Metadata\] guides\/custom: page has no JSON-LD/);
  assert.match(templateOnly.stderr, /\[Content\] guides\/custom: has 0 authored-content regions, expected exactly one/);

  // Fragment reference #top passes with double or single quotes, fails when only inside <template>.
  await writeIsolatedSite(work, { base: '/kestrel' });
  await writeFile(
    join(work, 'manifold.verify.mjs'),
    `import { COLLECTIONS, schema, buildCatalog, buildNavigationTree } from './catalog.mjs';
export default {
  collections: COLLECTIONS,
  schema,
  buildCatalog,
  buildNavigation: buildNavigationTree,
  components: {},
  fixedSurfaces: ['index.html', 'llms.txt', 'llms-full.txt', 'robots.txt'],
  references: () => [{ source: 'heading link', from: { collection: 'guides', id: 'custom' }, target: { kind: 'href', href: '#top' } }],
};
`,
  );
  const fragDouble = runCli(['verify', '--root', work], work);
  assert.equal(fragDouble.status, 0, fragDouble.stderr);

  const fragBaseHtml = await readFile(customPage, 'utf8');
  await writeFile(customPage, fragBaseHtml.replace('id="top"', "id='top'"));
  const fragSingle = runCli(['verify', '--root', work], work);
  assert.equal(fragSingle.status, 0, fragSingle.stderr);

  await writeFile(
    customPage,
    fragBaseHtml.replace('<h1 id="top">Custom Guide</h1>', '<h1>Custom Guide</h1><template><h1 id="top">Inert</h1></template>'),
  );
  const fragTemplate = runCli(['verify', '--root', work], work);
  assert.equal(fragTemplate.status, 1);
  assert.match(fragTemplate.stderr, /#top/);
});

test('automatic structural mode catches math, diagram, image, draft, and output failures without per-page manifests', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'manifold-auto-struct-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  // 1. Leaked draft URL in llms.txt + boundary control (draft /guide/ must NOT match published /guide/custom-slug/).
  await writeIsolatedSite(work, { base: '/' });
  await writeFile(join(work, 'dist', 'llms.txt'), '# Docs\n- https://docs.example.test/guide/custom-slug/\n- https://docs.example.test/guide/secret-draft/\n');
  let res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /\[Draft exclusion\] llms\.txt/);

  // Draft whose URL is a prefix of a published URL (/guide/ vs /guide/custom-slug/) must not false-positive.
  await writeIsolatedSite(work, { base: '/' });
  await writeFile(
    join(work, 'catalog.mjs'),
    `import { buildDocumentCatalog, buildNavigation, documentSchema, normalizeDocument } from ${JSON.stringify(fileURLToPath(new URL('../dist/content.js', import.meta.url)))};
export const COLLECTIONS = ['guides'];
export const schema = documentSchema();
export function buildCatalog(entries) {
  return buildDocumentCatalog({
    site: 'https://docs.example.test',
    base: '/',
    collections: [{ collection: 'guides', documents: entries.guides.map((e) => normalizeDocument('guides', e)) }],
    resolvePath: (doc) => (doc.id === 'custom' ? '/guide/custom-slug/' : '/guide/'),
    resolveSource: (doc) => ({ path: doc.id === 'custom' ? \`/guide/custom-slug\${doc.sourceFormat}\` : \`/guide/secret-draft\${doc.sourceFormat}\`, body: doc.body }),
  });
}
export const buildNavigationTree = (catalog) => buildNavigation(catalog, [{ kind: 'document', collection: 'guides', id: 'custom' }]);
`,
  );
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 0, res.stderr);
  await writeFile(join(work, 'dist', 'llms.txt'), '# Docs\n- [Custom Guide](https://docs.example.test/guide/custom-slug/)\n- [Draft](https://docs.example.test/guide/)\n');
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /\[Draft exclusion\] llms\.txt: names draft URL https:\/\/docs\.example\.test\/guide\//);

  // 2. katex-error and untypeset language-math caught automatically.
  await writeIsolatedSite(work, {
    base: '/',
    extraBody: '<span class="katex-error">\\bad</span><code class="language-math">x+1</code>',
  });
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Mathematics \(errors\)/);
  assert.match(res.stderr, /Mathematics \(instances\)/);

  // 3. Inline <svg> caught automatically.
  await writeIsolatedSite(work, {
    base: '/',
    extraBody: '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>',
  });
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Diagrams \(inline\)/);

  // 4. Unsafe <script> inside emitted diagram SVG caught automatically.
  await writeIsolatedSite(work, {
    base: '/',
    extraBody:
      '<figure data-component="Diagram"><img src="/diagrams/bad.svg" alt="Flow" aria-describedby="d1" /><figcaption>Cap</figcaption><p id="d1">Desc</p></figure>',
    extraFiles: {
      'diagrams/bad.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    },
  });
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Diagrams \(assets\).*<script>/);

  // 4b. Diagram with img, alt, caption, and description target but no src fails automatically.
  await writeIsolatedSite(work, {
    base: '/',
    extraBody:
      '<figure data-component="Diagram"><img alt="Flow" aria-describedby="d1" /><figcaption>Cap</figcaption><p id="d1">Desc</p></figure>',
  });
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Diagrams \(assets\).*no usable src/);

  // 4c. Single-quoted data-component='Diagram' with missing SVG fails automatically.
  await writeIsolatedSite(work, {
    base: '/',
    extraBody:
      "<figure data-component='Diagram'><img src='/diagrams/missing-sq.svg' alt='Flow' aria-describedby='d1' /><figcaption>Cap</figcaption><p id='d1'>Desc</p></figure>",
  });
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Diagrams \(assets\).*missing-sq\.svg was not emitted/);

  // 4d. Unreferenced malformed SVG under dist/diagrams/ fails automatically.
  await writeIsolatedSite(work, {
    base: '/',
    extraFiles: {
      'diagrams/orphan.svg': '<svg xmlns="http://www.w3.org/2000/svg"><g></svg>',
    },
  });
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /\[Diagrams \(assets\)\] diagrams\/orphan\.svg/);
  await rm(join(work, 'dist', 'diagrams', 'orphan.svg'));

  // 4e. Diagram description ID passes with single quotes, fails when only inside <template>.
  await writeIsolatedSite(work, {
    base: '/',
    extraBody:
      "<figure data-component='Diagram'><img src='/diagrams/good.svg' alt='Flow' aria-describedby='d1' /><figcaption>Cap</figcaption><p id='d1'>Desc</p></figure>",
    extraFiles: { 'diagrams/good.svg': CLEAN_SVG },
  });
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 0, res.stderr);

  await writeIsolatedSite(work, {
    base: '/',
    extraBody:
      '<figure data-component="Diagram"><img src="/diagrams/good.svg" alt="Flow" aria-describedby="d1" /><figcaption>Cap</figcaption><template><p id="d1">Desc</p></template></figure>',
    extraFiles: { 'diagrams/good.svg': CLEAN_SVG },
  });
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Diagrams \(accessibility\).*names 0 elements/);

  // 5. Missing srcset candidate caught automatically.
  await writeIsolatedSite(work, {
    base: '/',
    extraBody:
      '<figure data-component="Figure"><img src="/_astro/pic.abc.png" srcset="/_astro/pic.abc.png 2w, /_astro/missing.def.png 4w" sizes="100vw" width="2" height="2" alt="Chart" /><figcaption>Usage</figcaption></figure>',
    extraFiles: { '_astro/pic.abc.png': TINY_PNG },
  });
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Images \(assets\).*missing\.def\.png was not emitted/);

  // 6. Missing <Figure> alt caught automatically.
  await writeIsolatedSite(work, {
    base: '/',
    extraBody:
      '<figure data-component="Figure"><img src="/_astro/pic.abc.png" width="2" height="2" alt="" /><figcaption>Usage</figcaption></figure>',
    extraFiles: { '_astro/pic.abc.png': TINY_PNG },
  });
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Images \(accessibility\).*missing or empty alt/);

  // 7. Missing published HTML page caught automatically.
  await writeIsolatedSite(work, { base: '/' });
  await rm(join(work, 'dist', 'guide', 'custom-slug', 'index.html'));
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /custom-slug/);

  // 8. Stale Typst provenance caught automatically during manifold verify without manifests.
  await writeIsolatedSite(work, {
    base: '/',
    extraFiles: { 'diagrams/flow.svg': CLEAN_SVG },
  });
  await mkdir(join(work, 'figures'), { recursive: true });
  await mkdir(join(work, 'public', 'diagrams'), { recursive: true });
  await mkdir(join(work, 'diagrams'), { recursive: true });
  const themeBytes = Buffer.from('#let figure-page(body) = body\n');
  const sourceBytes = Buffer.from('#import "theme.typ": *\n');
  await writeFile(join(work, 'figures', 'theme.typ'), themeBytes);
  await writeFile(join(work, 'figures', 'flow.typ'), sourceBytes);
  await writeFile(join(work, 'public', 'diagrams', 'flow.svg'), CLEAN_SVG);
  await writeFile(
    join(work, 'figures', 'lock.json'),
    JSON.stringify({
      typst: {
        version: '0.13.1',
        platforms: {
          [platformKey()]: {
            url: 'https://github.com/typst/typst/releases/download/v0.13.1/typst-test.tar.xz',
            archiveSha256: 'e'.repeat(64),
            member: 'typst-test/typst',
            binarySha256: 'a'.repeat(64),
          },
        },
      },
      packages: [{ namespace: 'preview', name: 'fletcher', version: '0.5.7', source: 'https://packages.typst.org/preview/fletcher-0.5.7.tar.gz', archiveSha256: 'f'.repeat(64), treeSha256: 'b'.repeat(64), license: 'MIT' }],
      fonts: [{ file: 'DejaVuSans.ttf', license: 'Bitstream-Vera', sha256: 'c'.repeat(64) }],
      notices: [{ file: 'licenses/notice.txt', for: 'fletcher', source: 'https://example.test/license', sha256: 'd'.repeat(64) }],
    }),
  );
  await writeFile(
    join(work, 'figures', 'figures.json'),
    JSON.stringify({ figures: [{ name: 'flow', kind: 'fletcher', source: 'figures/flow.typ', output: 'public/diagrams/flow.svg' }] }),
  );
  await writeFile(
    join(work, 'diagrams', 'provenance.json'),
    JSON.stringify({
      typst: {
        generator: { name: 'typst', version: '0.13.1', platform: platformKey(), binarySha256: 'a'.repeat(64), flags: [...TYPST_FLAGS], offline: OFFLINE_PROXY },
        packages: [{ id: '@preview/fletcher:0.5.7', treeSha256: 'b'.repeat(64) }],
        fonts: [{ file: 'DejaVuSans.ttf', sha256: 'c'.repeat(64) }],
        theme: { path: THEME, sha256: sha256(themeBytes) },
        normalizer: { id: PACKAGED_NORMALIZER_ID, sha256: '0'.repeat(64) },
        figures: [
          {
            name: 'flow',
            kind: 'fletcher',
            source: 'figures/flow.typ',
            sourceSha256: sha256(sourceBytes),
            inputs: [
              { path: 'figures/flow.typ', sha256: sha256(sourceBytes) },
              { path: THEME, sha256: sha256(themeBytes) },
            ],
            output: 'public/diagrams/flow.svg',
            outputSha256: sha256(Buffer.from(CLEAN_SVG)),
          },
        ],
      },
    }),
  );
  res = runCli(['verify', '--root', work], work);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /Diagrams \(provenance\).*normalizer changed/);
});

test('strict manifest mode and flattenSvg retain exact guard semantics', () => {
  const mathBad = mathFindings({
    where: 'page',
    html: '<span class="katex-error">\\frac{1}{</span>',
    expected: [{ tex: 'x', display: false }],
  });
  assert.ok(mathBad.some((f) => f.guideline === 'Mathematics (errors)'));
  assert.ok(mathBad.some((f) => f.guideline === 'Mathematics (instances)'));

  // Automatic math detection handles both double- and single-quoted HTML attributes identically.
  const untypesetDouble = mathFindings({
    where: 'page',
    html: '<article data-authored-content><code class="language-math">x+1</code></article>',
  });
  const untypesetSingle = mathFindings({
    where: 'page',
    html: "<article data-authored-content><code class='language-math'>x+1</code></article>",
  });
  assert.deepEqual(untypesetSingle, untypesetDouble);
  assert.ok(untypesetSingle.some((f) => f.guideline === 'Mathematics (instances)'));
  assert.ok(untypesetSingle.some((f) => f.guideline === 'Mathematics (stylesheet)'));

  const katexCss = new Map([['/katex.css', '.katex { font: 1em KaTeX_Main; } @font-face { src: url(/fonts/KaTeX_Main-Regular.woff2); }']]);
  const validKatexDouble = mathFindings({
    where: 'page',
    html:
      '<head><link rel="stylesheet" href="/katex.css"></head>' +
      '<article data-authored-content><span class="katex"><math><annotation encoding="application/x-tex">x+1</annotation></math><span class="katex-html" aria-hidden="true">x+1</span></span></article>',
    stylesheets: katexCss,
    emitted: (href) => href === '/fonts/KaTeX_Main-Regular.woff2',
  });
  const validKatexSingle = mathFindings({
    where: 'page',
    html:
      "<head><link rel='stylesheet' href='/katex.css'></head>" +
      "<article data-authored-content><span class='katex'><math><annotation encoding='application/x-tex'>x+1</annotation></math><span class='katex-html' aria-hidden='true'>x+1</span></span></article>",
    stylesheets: katexCss,
    emitted: (href) => href === '/fonts/KaTeX_Main-Regular.woff2',
  });
  assert.deepEqual(validKatexDouble, []);
  assert.deepEqual(validKatexSingle, []);

  const svgBad = svgAssetFindings('<svg xmlns="http://www.w3.org/2000/svg"><a href="https://evil.test">x</a></svg>');
  assert.ok(svgBad.some((p) => p.includes('<a>')));

  const flat = flattenSvg(
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' +
      '<defs><symbol id="g0" overflow="visible"><path d="M0 0h5v5h-5Z"/></symbol></defs>' +
      '<use xlink:href="#g0" x="10" y="20" fill="#000"/></svg>',
  );
  assert.equal(svgAssetFindings(flat.svg).length, 0);
  assert.equal(flat.report.scopes[0].glyphGroups, 1);

  const diagBad = diagramFindings({
    where: 'page',
    html: '<article data-authored-content><pre><code class="language-mermaid">graph TD;A-->B</code></pre></article>',
    expected: [],
  });
  assert.ok(diagBad.some((f) => f.guideline === 'Diagrams (unrendered)'));

  assert.deepEqual(
    diagramFindings({
      where: 'page',
      html:
        '<article data-authored-content><figure data-component="Diagram"><img src="/diagrams/flow.svg" alt="R&amp;D flow" aria-describedby="d1" /><figcaption>R&amp;D caption</figcaption><p id="d1">R&amp;D description</p></figure></article>',
      expected: [{ src: '/diagrams/flow.svg', alt: 'R&D flow', caption: 'R&D caption', description: 'R&D description' }],
      asset: (p) => (p === '/diagrams/flow.svg' ? CLEAN_SVG : undefined),
    }),
    [],
  );

  const imgBad = imageFindings({
    where: 'page',
    html: '<article data-authored-content><img src="/_astro/pic.abc.png" width="2" height="2" alt="" /></article>',
    expected: [{ kind: 'markdown', source: './pic.png', alt: 'Chart' }],
    asset: () => TINY_PNG,
  });
  assert.ok(imgBad.some((f) => f.guideline === 'Images (accessibility)'));
});

test('Typst figures build deterministically offline, pass check, and fail when installed packaged normalizer mutates', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'manifold-typst-prov-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  const key = platformKey();
  const themeBytes = Buffer.from('#let figure-page(body) = body\n');
  const sourceBytes = Buffer.from('#import "theme.typ": *\n#show: figure-page\n');
  const fontBytes = Buffer.from('fake-font-bytes\n');
  const noticeBytes = Buffer.from('MIT license notice\n');

  // Fake deterministic Typst executable that asserts offline proxy refusal and emits a symbol/use SVG.
  const fakeTypst = `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
if (process.env.HTTPS_PROXY !== ${JSON.stringify(OFFLINE_PROXY)}) {
  console.error('expected offline proxy');
  process.exit(1);
}
const args = process.argv.slice(2);
const depsIdx = args.indexOf('--deps');
const depsPath = args[depsIdx + 1];
const source = args[args.length - 2];
const out = args[args.length - 1];
writeFileSync(depsPath, JSON.stringify({ inputs: [source, 'figures/theme.typ', 'figures/packages/preview/fletcher/0.5.7/lib.typ'] }));
writeFileSync(
  out,
  '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 40" width="100" height="40">' +
    '<defs><symbol id="g0" overflow="visible"><path d="M0 0h10v10h-10Z"/></symbol></defs>' +
    '<use xlink:href="#g0" x="5" y="5" fill="#111"/></svg>\\n',
);
`;

  // Write an isolated consumer project with NO scripts/flatten-svg.mjs at all.
  await mkdir(join(work, 'figures', '.bin'), { recursive: true });
  await mkdir(join(work, 'figures', 'packages', 'preview', 'fletcher', '0.5.7'), { recursive: true });
  await mkdir(join(work, 'figures', 'fonts'), { recursive: true });
  await mkdir(join(work, 'figures', 'licenses'), { recursive: true });

  const binPath = join(work, 'figures', '.bin', 'typst');
  await writeFile(binPath, fakeTypst);
  await chmod(binPath, 0o755);
  await writeFile(join(work, 'figures', 'packages', 'preview', 'fletcher', '0.5.7', 'lib.typ'), '#let diagram() = []\n');
  await writeFile(join(work, 'figures', 'fonts', 'DejaVuSans.ttf'), fontBytes);
  await writeFile(join(work, 'figures', 'licenses', 'notice.txt'), noticeBytes);
  await writeFile(join(work, 'figures', 'theme.typ'), themeBytes);
  await writeFile(join(work, 'figures', 'flow.typ'), sourceBytes);

  const binSha = sha256(await readFile(binPath));
  const pkgSha = await treeDigest(join(work, 'figures', 'packages', 'preview', 'fletcher', '0.5.7'));
  const fontSha = sha256(fontBytes);
  const noticeSha = sha256(noticeBytes);

  const lock = {
    typst: {
      version: '0.13.1',
      platforms: {
        [key]: {
          url: 'https://github.com/typst/typst/releases/download/v0.13.1/typst-x86_64-unknown-linux-musl.tar.xz',
          archiveSha256: 'e'.repeat(64),
          member: 'typst-x86_64-unknown-linux-musl/typst',
          binarySha256: binSha,
        },
      },
    },
    packages: [
      {
        namespace: 'preview',
        name: 'fletcher',
        version: '0.5.7',
        source: 'https://packages.typst.org/preview/fletcher-0.5.7.tar.gz',
        archiveSha256: 'f'.repeat(64),
        treeSha256: pkgSha,
        license: 'MIT',
      },
    ],
    fonts: [{ file: 'DejaVuSans.ttf', license: 'Bitstream-Vera', sha256: fontSha }],
    notices: [{ file: 'licenses/notice.txt', for: 'fletcher', source: 'https://example.test/license', sha256: noticeSha }],
  };
  const spec = {
    figures: [{ name: 'flow', kind: 'fletcher', source: 'figures/flow.typ', output: 'public/diagrams/flow.svg' }],
  };
  await writeFile(join(work, 'figures', 'lock.json'), JSON.stringify(lock, null, 2));
  await writeFile(join(work, 'figures', 'figures.json'), JSON.stringify(spec, null, 2));

  // 1. manifold figures verify passes against the locked inputs & binary.
  const verifyRes = runCli(['figures', 'verify', '--root', work], work);
  assert.equal(verifyRes.status, 0, verifyRes.stderr);

  // 2. manifold figures build runs offline twice and produces byte-identical SVG + provenance.
  const build1 = runCli(['figures', 'build', '--root', work], work);
  assert.equal(build1.status, 0, build1.stderr);
  const svg1 = await readFile(join(work, 'public', 'diagrams', 'flow.svg'));
  const prov1 = await readFile(join(work, 'diagrams', 'provenance.json'), 'utf8');
  assert.equal(svgAssetFindings(svg1.toString('utf8')).length, 0);
  const parsedProv = JSON.parse(prov1);
  assert.equal(parsedProv.typst.normalizer.id, PACKAGED_NORMALIZER_ID);
  assert.equal(parsedProv.typst.normalizer.sha256, sha256(packagedNormalizerBytes()));

  const build2 = runCli(['figures', 'build', '--root', work], work);
  assert.equal(build2.status, 0, build2.stderr);
  assert.deepEqual(await readFile(join(work, 'public', 'diagrams', 'flow.svg')), svg1);
  assert.equal(await readFile(join(work, 'diagrams', 'provenance.json'), 'utf8'), prov1);

  // 3. Direct CLI check passes with zero local scripts/flatten-svg.mjs.
  const ok = runCli(['figures', 'check', '--root', work], work);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /diagrams\/provenance\.json is current/);

  // 4. Varying the packaged normalizer bytes fails with stale provenance.
  const files = {
    [THEME]: themeBytes,
    'figures/flow.typ': sourceBytes,
    'public/diagrams/flow.svg': svg1,
  };
  const mutatedFindings = typstProvenanceFindings({
    spec,
    lock,
    provenance: parsedProv.typst,
    read: (p) => files[p],
    emitted: (p) => (p === 'diagrams/flow.svg' ? svg1 : undefined),
    normalizerBytes: Buffer.concat([packagedNormalizerBytes(), Buffer.from('\n// changed\n')]),
  });
  assert.equal(mutatedFindings.length, 1);
  assert.equal(mutatedFindings[0].where, PACKAGED_NORMALIZER_ID);
  assert.match(mutatedFindings[0].detail, /normalizer changed since the figures were built/);

  // 5. Installed-package copy test: mutate the actual installed dist/tools/flatten-svg.js and run its CLI!
  const installedCopy = join(work, 'installed-manifold');
  await mkdir(installedCopy, { recursive: true });
  await cp(join(PKG_ROOT, 'dist'), join(installedCopy, 'dist'), { recursive: true });
  await cp(join(PKG_ROOT, 'package.json'), join(installedCopy, 'package.json'));
  await symlink(join(PKG_ROOT, 'node_modules'), join(installedCopy, 'node_modules'));
  const copiedFlattener = join(installedCopy, 'dist', 'tools', 'flatten-svg.js');
  assert.ok(packagedNormalizerPath().endsWith('dist/tools/flatten-svg.js'));
  await writeFile(copiedFlattener, `${await readFile(copiedFlattener, 'utf8')}\n// normalizer mutation control\n`);

  const stale = spawnSync(process.execPath, [join(installedCopy, 'dist', 'cli.js'), 'figures', 'check', '--root', work], {
    cwd: work,
    encoding: 'utf8',
  });
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /@maquinista-dev\/manifold\/tools\/flatten-svg: the normalizer changed/);
});

test('loadMarkdownCollections + verifyDocumentSite work programmatically', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'manifold-prog-verify-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  await writeIsolatedSite(work, { base: '/' });

  const schema = documentSchema();
  const entries = await loadMarkdownCollections({ root: work, collections: ['guides'], schema });
  assert.equal(entries.guides.length, 2);

  const result = await verifyDocumentSite(
    {
      collections: ['guides'],
      schema,
      buildCatalog: (loaded) =>
        buildDocumentCatalog({
          site: 'https://docs.example.test',
          collections: [{ collection: 'guides', documents: loaded.guides.map((e) => normalizeDocument('guides', e)) }],
          resolvePath: (doc) => (doc.id === 'custom' ? '/guide/custom-slug/' : `/guide/${doc.id}/`),
          resolveSource: (doc) => ({ path: doc.id === 'custom' ? '/guide/custom-slug.md' : `/guide/${doc.id}${doc.sourceFormat}`, body: doc.body }),
        }),
      buildNavigation: (catalog) => buildNavigation(catalog, [{ kind: 'document', collection: 'guides', id: 'custom' }]),
      components: {},
      fixedSurfaces: ['index.html', 'llms.txt', 'llms-full.txt', 'robots.txt'],
    },
    { root: work, entries },
  );
  assert.deepEqual(result.findings, []);
  assert.equal(result.summary.published, 1);
  assert.equal(result.summary.drafts, 1);
});

test('authored-content region counting refuses lookalike markers, nested marked articles, and sibling marked articles', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'manifold-authored-regions-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  assert.equal(authoredRegions('<article data-authored-content><p>ok</p></article>').length, 1);
  assert.equal(authoredRegions('<article data-authored-content-preview><p>no</p></article>').length, 0);
  assert.equal(
    authoredRegions('<article data-authored-content><article data-authored-content><p>nested</p></article></article>').length,
    2,
  );
  assert.equal(
    authoredRegions('<article data-authored-content><article><p>unmarked nested</p></article></article>').length,
    1,
  );

  // Baseline clean control passes.
  await writeIsolatedSite(work, { base: '/' });
  assert.equal(runCli(['verify', '--root', work], work).status, 0);

  const pagePath = join(work, 'dist', 'guide', 'custom-slug', 'index.html');
  const cleanHtml = await readFile(pagePath, 'utf8');

  // Lookalike attribute data-authored-content-preview must fail (0 regions).
  await writeFile(pagePath, cleanHtml.replace('data-authored-content', 'data-authored-content-preview'));
  const lookalike = runCli(['verify', '--root', work], work);
  assert.equal(lookalike.status, 1);
  assert.match(lookalike.stderr, /has 0 authored-content regions, expected exactly one/);

  // Nested marked articles must fail (2 regions).
  await writeFile(
    pagePath,
    cleanHtml.replace('<p>Hello guide.</p>', '<article data-authored-content><p>Hello guide.</p></article>'),
  );
  const nested = runCli(['verify', '--root', work], work);
  assert.equal(nested.status, 1);
  assert.match(nested.stderr, /has 2 authored-content regions, expected exactly one/);

  // Sibling marked articles must fail (2 regions).
  await writeIsolatedSite(work, { base: '/', duplicateAuthored: true });
  const sibling = runCli(['verify', '--root', work], work);
  assert.equal(sibling.status, 1);
  assert.match(sibling.stderr, /has 2 authored-content regions, expected exactly one/);
});

test('MDX prop verification parses single/double quotes, ignores fenced examples, and verifies configured attributeProps', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'manifold-mdx-props-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  await writeIsolatedSite(work, { base: '/kestrel' });
  await rm(join(work, 'src', 'content', 'guides', 'custom.md'));
  await writeFile(
    join(work, 'src', 'content', 'guides', 'custom.mdx'),
    `---
title: Custom Guide
description: MDX component controls.
draft: false
---

<Note title="Double Title" note="Double quoted R&D text" />
<Note title='Single Title' note='Single quoted text' />
<Diagram src="/diagrams/flow.svg" alt="Flow alt text" caption="R&D caption" description="R&D description" />

\`\`\`mdx
<Note note="Fenced literal example not rendered in prose" />
\`\`\`
`,
  );
  await rm(join(work, 'dist', 'guide', 'custom-slug.md'), { force: true });
  await writeFile(join(work, 'dist', 'guide', 'custom-slug.mdx'), 'raw mdx\n');
  await mkdir(join(work, 'dist', 'diagrams'), { recursive: true });
  await writeFile(join(work, 'dist', 'diagrams', 'flow.svg'), CLEAN_SVG);

  const pagePath = join(work, 'dist', 'guide', 'custom-slug', 'index.html');
  const makePage = ({ doubleText = 'Double quoted R&amp;D text', singleText = 'Single quoted text', diagramAlt = 'Flow alt text' } = {}) =>
    `<!doctype html><html lang="en"><head>` +
    `<link rel="canonical" href="https://docs.example.test/kestrel/guide/custom-slug/">` +
    `<script type="application/ld+json">{"@type":"TechArticle"}</script>` +
    `</head><body><article data-authored-content>` +
    `<h1>Custom Guide</h1>` +
    `<aside data-component="Note"><strong>Double Title</strong><p>${doubleText}</p></aside>` +
    `<aside data-component="Note"><strong>Single Title</strong><p>${singleText}</p></aside>` +
    `<figure data-component="Diagram"><img src="/kestrel/diagrams/flow.svg" ${diagramAlt === null ? '' : `alt="${diagramAlt}"`} aria-describedby="d1" /><figcaption>R&amp;D caption</figcaption><p id="d1">R&amp;D description</p></figure>` +
    `<pre><code>&lt;Note note=&quot;Fenced literal example&quot; /&gt;</code></pre>` +
    `</article></body></html>`;

  // Clean MDX page with fenced literal example passes (fenced example is NOT flagged).
  await writeFile(pagePath, makePage());
  const clean = runCli(['verify', '--root', work], work);
  assert.equal(clean.status, 0, clean.stderr);

  // Omitted single-quoted Note prop fails.
  await writeFile(pagePath, makePage({ singleText: 'Replaced' }));
  const badSingle = runCli(['verify', '--root', work], work);
  assert.equal(badSingle.status, 1);
  assert.match(badSingle.stderr, /<Note note="…"> text is not rendered: "Single quoted text"/);

  // Omitted double-quoted Note prop fails.
  await writeFile(pagePath, makePage({ doubleText: 'Replaced' }));
  const badDouble = runCli(['verify', '--root', work], work);
  assert.equal(badDouble.status, 1);
  assert.match(badDouble.stderr, /<Note note="…"> text is not rendered: "Double quoted R&D text"/);

  // Missing configured attribute prop (Diagram alt) fails.
  await writeFile(pagePath, makePage({ diagramAlt: null }));
  const badAttr = runCli(['verify', '--root', work], work);
  assert.equal(badAttr.status, 1);
  assert.match(badAttr.stderr, /<Diagram alt="…"> attribute is not rendered: "Flow alt text"/);

  // Putting the Note text or Diagram alt ONLY inside a nested <template> inside <article data-authored-content> must still fail.
  await writeFile(
    pagePath,
    makePage({ doubleText: 'Replaced' }).replace('</article>', '<template><p>Double quoted R&amp;D text</p></template></article>'),
  );
  const templateText = runCli(['verify', '--root', work], work);
  assert.equal(templateText.status, 1);
  assert.match(templateText.stderr, /<Note note="…"> text is not rendered: "Double quoted R&D text"/);

  await writeFile(
    pagePath,
    makePage({ diagramAlt: null }).replace('</article>', '<template><img alt="Flow alt text" /></template></article>'),
  );
  const templateAttr = runCli(['verify', '--root', work], work);
  assert.equal(templateAttr.status, 1);
  assert.match(templateAttr.stderr, /<Diagram alt="…"> attribute is not rendered: "Flow alt text"/);
});

test('manifold figures check fails when figures.json or provenance.json is missing, and --normalizer executes the custom module', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'manifold-figures-controls-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  const key = platformKey();
  const themeBytes = Buffer.from('#let figure-page(body) = body\n');
  const sourceBytes = Buffer.from('#import "theme.typ": *\n#show: figure-page\n');
  const fontBytes = Buffer.from('fake-font-bytes\n');
  const noticeBytes = Buffer.from('MIT license notice\n');

  const fakeTypst = `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const depsPath = args[args.indexOf('--deps') + 1];
const source = args[args.length - 2];
const out = args[args.length - 1];
writeFileSync(depsPath, JSON.stringify({ inputs: [source, 'figures/theme.typ', 'figures/packages/preview/fletcher/0.5.7/lib.typ'] }));
writeFileSync(out, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40" width="100" height="40"><rect width="100" height="40" fill="#fff"/></svg>\\n');
`;

  await mkdir(join(work, 'figures', '.bin'), { recursive: true });
  await mkdir(join(work, 'figures', 'packages', 'preview', 'fletcher', '0.5.7'), { recursive: true });
  await mkdir(join(work, 'figures', 'fonts'), { recursive: true });
  await mkdir(join(work, 'figures', 'licenses'), { recursive: true });
  await mkdir(join(work, 'scripts'), { recursive: true });

  const binPath = join(work, 'figures', '.bin', 'typst');
  await writeFile(binPath, fakeTypst);
  await chmod(binPath, 0o755);
  await writeFile(join(work, 'figures', 'packages', 'preview', 'fletcher', '0.5.7', 'lib.typ'), '#let diagram() = []\n');
  await writeFile(join(work, 'figures', 'fonts', 'DejaVuSans.ttf'), fontBytes);
  await writeFile(join(work, 'figures', 'licenses', 'notice.txt'), noticeBytes);
  await writeFile(join(work, 'figures', 'theme.typ'), themeBytes);
  await writeFile(join(work, 'figures', 'flow.typ'), sourceBytes);

  const lock = {
    typst: {
      version: '0.13.1',
      platforms: {
        [key]: {
          url: 'https://github.com/typst/typst/releases/download/v0.13.1/typst-x86_64-unknown-linux-musl.tar.xz',
          archiveSha256: 'e'.repeat(64),
          member: 'typst-x86_64-unknown-linux-musl/typst',
          binarySha256: sha256(await readFile(binPath)),
        },
      },
    },
    packages: [
      {
        namespace: 'preview',
        name: 'fletcher',
        version: '0.5.7',
        source: 'https://packages.typst.org/preview/fletcher-0.5.7.tar.gz',
        archiveSha256: 'f'.repeat(64),
        treeSha256: await treeDigest(join(work, 'figures', 'packages', 'preview', 'fletcher', '0.5.7')),
        license: 'MIT',
      },
    ],
    fonts: [{ file: 'DejaVuSans.ttf', license: 'Bitstream-Vera', sha256: sha256(fontBytes) }],
    notices: [{ file: 'licenses/notice.txt', for: 'fletcher', source: 'https://example.test/license', sha256: sha256(noticeBytes) }],
  };
  const spec = { figures: [{ name: 'flow', kind: 'fletcher', source: 'figures/flow.typ', output: 'public/diagrams/flow.svg' }] };
  await writeFile(join(work, 'figures', 'lock.json'), JSON.stringify(lock, null, 2));
  await writeFile(join(work, 'figures', 'figures.json'), JSON.stringify(spec, null, 2));

  // Build baseline with default packaged normalizer.
  assert.equal(runCli(['figures', 'build', '--root', work], work).status, 0);
  assert.equal(runCli(['figures', 'check', '--root', work], work).status, 0);

  // 1. Missing figures/figures.json alone fails figures check.
  const specRaw = await readFile(join(work, 'figures', 'figures.json'), 'utf8');
  const provRaw = await readFile(join(work, 'diagrams', 'provenance.json'), 'utf8');
  await rm(join(work, 'figures', 'figures.json'));
  const noSpec = runCli(['figures', 'check', '--root', work], work);
  assert.equal(noSpec.status, 1);
  assert.match(noSpec.stderr, /figures\/figures\.json: is missing/);

  // 2. Missing both figures/figures.json and diagrams/provenance.json fails figures check.
  await rm(join(work, 'diagrams', 'provenance.json'));
  const noBoth = runCli(['figures', 'check', '--root', work], work);
  assert.equal(noBoth.status, 1);
  assert.match(noBoth.stderr, /figures\/figures\.json: is missing/);
  assert.match(noBoth.stderr, /diagrams\/provenance\.json: is missing/);

  // 3. Missing diagrams/provenance.json alone fails figures check.
  await writeFile(join(work, 'figures', 'figures.json'), specRaw);
  const noProv = runCli(['figures', 'check', '--root', work], work);
  assert.equal(noProv.status, 1);
  assert.match(noProv.stderr, /diagrams\/provenance\.json: is missing/);
  await writeFile(join(work, 'diagrams', 'provenance.json'), provRaw);

  // 4. Failing custom --normalizer module must fail figures build.
  await writeFile(join(work, 'scripts', 'broken-normalizer.mjs'), 'throw new Error("broken custom normalizer");\n');
  const brokenNorm = runCli(['figures', 'build', '--root', work, '--normalizer', 'scripts/broken-normalizer.mjs'], work);
  assert.equal(brokenNorm.status, 1);
  assert.match(brokenNorm.stderr, /broken custom normalizer/);

  // 5. Working custom --normalizer module is actually executed and bound in provenance.
  await writeFile(
    join(work, 'scripts', 'custom-normalizer.mjs'),
    `export function flattenSvg(svg) { return { svg: svg.replace('<rect ', '<title>custom-marker</title><rect ') }; }\n`,
  );
  const customBuild = runCli(['figures', 'build', '--root', work, '--normalizer', 'scripts/custom-normalizer.mjs'], work);
  assert.equal(customBuild.status, 0, customBuild.stderr);
  const emittedSvg = await readFile(join(work, 'public', 'diagrams', 'flow.svg'), 'utf8');
  assert.match(emittedSvg, /<title>custom-marker<\/title>/);
  const customProv = JSON.parse(await readFile(join(work, 'diagrams', 'provenance.json'), 'utf8'));
  assert.equal(customProv.typst.normalizer.path, 'scripts/custom-normalizer.mjs');
  assert.equal(customProv.typst.normalizer.sha256, sha256(await readFile(join(work, 'scripts', 'custom-normalizer.mjs'))));
  assert.equal(runCli(['figures', 'check', '--root', work, '--normalizer', 'scripts/custom-normalizer.mjs'], work).status, 0);

  // 6. Absolute path to a custom --normalizer inside the site works consistently for build AND check.
  const absNorm = join(work, 'scripts', 'custom-normalizer.mjs');
  const absBuild = runCli(['figures', 'build', '--root', work, '--normalizer', absNorm], work);
  assert.equal(absBuild.status, 0, absBuild.stderr);
  const absCheck = runCli(['figures', 'check', '--root', work, '--normalizer', absNorm], work);
  assert.equal(absCheck.status, 0, absCheck.stderr);
});

test('imageFindings rejects images with no usable source and missing picture/source srcset candidates', () => {
  const assets = {
    '/_astro/pic.abc.png': TINY_PNG,
    '/_astro/pic-2w.abc.png': TINY_PNG,
  };
  const asset = (p) => assets[p];

  // Clean responsive <picture> passes.
  const clean = imageFindings({
    where: 'page',
    html:
      '<article data-authored-content><picture>' +
      '<source srcset="/_astro/pic-2w.abc.png 2w" sizes="100vw" />' +
      '<img src="/_astro/pic.abc.png" width="2" height="2" alt="Chart" />' +
      '</picture></article>',
    asset,
  });
  assert.deepEqual(clean, []);

  // Authored <img> with dimensions and alt but no src or srcset fails.
  const noSource = imageFindings({
    where: 'page',
    html: '<article data-authored-content><img width="2" height="2" alt="Chart" /></article>',
    asset,
  });
  assert.ok(noSource.some((f) => f.guideline === 'Images (assets)' && /no usable source/.test(f.detail)));

  // <picture> whose fallback <img> resolves but whose <source srcset> names a missing file fails.
  const missingPictureCandidate = imageFindings({
    where: 'page',
    html:
      '<article data-authored-content><picture>' +
      '<source srcset="/_astro/missing-candidate.def.png 2w" sizes="100vw" />' +
      '<img src="/_astro/pic.abc.png" width="2" height="2" alt="Chart" />' +
      '</picture></article>',
    asset,
  });
  assert.ok(
    missingPictureCandidate.some((f) => f.guideline === 'Images (assets)' && /missing-candidate\.def\.png was not emitted/.test(f.detail)),
  );

  // <img> with no src but a missing srcset candidate still checks srcset and fails.
  const missingSrcsetOnly = imageFindings({
    where: 'page',
    html: '<article data-authored-content><img srcset="/_astro/missing-only.def.png 2w" sizes="100vw" width="2" height="2" alt="Chart" /></article>',
    asset,
  });
  assert.ok(
    missingSrcsetOnly.some((f) => f.guideline === 'Images (assets)' && /missing-only\.def\.png was not emitted/.test(f.detail)),
  );

  // Square 100x100 SVG via srcset-only (no src) and picture-only source checks declared aspect ratio.
  const squareSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" fill="#fff"/></svg>');
  const svgAsset = (p) => (p === '/_astro/square.abc.svg' ? squareSvg : undefined);

  assert.deepEqual(
    imageFindings({
      where: 'page',
      html: '<article data-authored-content><img srcset="/_astro/square.abc.svg 100w" sizes="100vw" width="100" height="100" alt="Square" /></article>',
      asset: svgAsset,
    }),
    [],
  );
  const badRatioSrcsetOnly = imageFindings({
    where: 'page',
    html: '<article data-authored-content><img srcset="/_astro/square.abc.svg 100w" sizes="100vw" width="200" height="100" alt="Square" /></article>',
    asset: svgAsset,
  });
  assert.ok(badRatioSrcsetOnly.some((f) => f.guideline === 'Images (dimensions)' && /not the ratio of 200×100/.test(f.detail)));

  assert.deepEqual(
    imageFindings({
      where: 'page',
      html:
        '<article data-authored-content><picture>' +
        '<source srcset="/_astro/square.abc.svg 100w" sizes="100vw" />' +
        '<img width="100" height="100" alt="Square" />' +
        '</picture></article>',
      asset: svgAsset,
    }),
    [],
  );
  const badRatioPictureOnly = imageFindings({
    where: 'page',
    html:
      '<article data-authored-content><picture>' +
      '<source srcset="/_astro/square.abc.svg 100w" sizes="100vw" />' +
      '<img width="200" height="100" alt="Square" />' +
      '</picture></article>',
    asset: svgAsset,
  });
  assert.ok(badRatioPictureOnly.some((f) => f.guideline === 'Images (dimensions)' && /not the ratio of 200×100/.test(f.detail)));

  // Compact srcset (no space after comma) parses all candidates and reports a missing second candidate.
  const twoSvgAssets = (p) => (p === '/_astro/a.abc.svg' || p === '/_astro/b.abc.svg' ? squareSvg : undefined);
  assert.deepEqual(
    imageFindings({
      where: 'page',
      html: '<article data-authored-content><img srcset="/_astro/a.abc.svg 1x,/_astro/b.abc.svg 2x" width="100" height="100" alt="Compact" /></article>',
      asset: twoSvgAssets,
    }),
    [],
  );
  const compactMissingSecond = imageFindings({
    where: 'page',
    html: '<article data-authored-content><img srcset="/_astro/a.abc.svg 1x,/_astro/missing-b.abc.svg 2x" width="100" height="100" alt="Compact" /></article>',
    asset: twoSvgAssets,
  });
  assert.ok(compactMissingSecond.some((f) => f.guideline === 'Images (assets)' && /missing-b\.abc\.svg was not emitted/.test(f.detail)));

  // Entity-bearing Figure caption preserves "R&D" across htmlparser2 entity callbacks.
  assert.deepEqual(
    imageFindings({
      where: 'page',
      html: '<article data-authored-content><figure data-component="Figure"><img src="/_astro/a.abc.svg" width="100" height="100" alt="R&amp;D" /><figcaption>R&amp;D chart</figcaption></figure></article>',
      expected: [{ kind: 'figure', source: './a.svg', alt: 'R&D', caption: 'R&D chart' }],
      asset: twoSvgAssets,
    }),
    [],
  );
});

test('real Astro 7.4.1 build matches loadMarkdownCollections entry IDs for frontmatter slug and slug-normalized filenames', async (t) => {
  assert.equal(astroEntryId('file-name.md', { slug: 'named-route' }), 'named-route');
  assert.equal(astroEntryId('Getting Started!.md', {}), 'getting-started');
  assert.equal(astroEntryId('Math①.md', {}), 'math');
  assert.equal(astroEntryId('section/Sub Page/index.md', {}), 'section/sub-page');

  const work = await mkdtemp(join(tmpdir(), 'manifold-real-astro-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  const contentUrl = fileURLToPath(new URL('../dist/content.js', import.meta.url));
  const surfacesUrl = fileURLToPath(new URL('../dist/surfaces.js', import.meta.url));
  await mkdir(join(work, 'src', 'content', 'guides', 'section', 'Sub Page'), { recursive: true });
  await mkdir(join(work, 'src', 'content', 'guides', '.notes'), { recursive: true });
  await mkdir(join(work, 'src', 'pages', 'guides'), { recursive: true });

  // Hidden dotdir markdown file excluded by Astro 7.4.1's default glob must also be ignored by loadMarkdownCollections.
  await writeFile(
    join(work, 'src', 'content', 'guides', '.notes', 'scratch.md'),
    '---\ntitle: Hidden Scratch\ndescription: Excluded by Astro default glob.\ndraft: false\n---\n\nScratch.\n',
  );

  await writeFile(
    join(work, 'src', 'content', 'guides', 'file-name.md'),
    '---\ntitle: Named Route\ndescription: Frontmatter slug override.\nslug: named-route\ndraft: false\n---\n\nNamed route body.\n',
  );
  await writeFile(
    join(work, 'src', 'content', 'guides', 'Getting Started!.md'),
    '---\ntitle: Getting Started\ndescription: Filename requiring slug normalization.\ndraft: false\n---\n\nStarted body.\n',
  );
  await writeFile(
    join(work, 'src', 'content', 'guides', 'Math①.md'),
    '---\ntitle: Math Notes\ndescription: Unicode circled digit stripped by Astro github-slugger.\ndraft: false\n---\n\nMath body.\n',
  );
  await writeFile(
    join(work, 'src', 'content', 'guides', 'bom-entry.md'),
    '\uFEFF---\ntitle: BOM Entry\ndescription: Starts with UTF-8 BOM.\nslug: bom-route\ndraft: false\n---\n\nBOM body.\n',
  );
  await writeFile(
    join(work, 'src', 'content', 'guides', 'leading-blank.md'),
    '\n\n---\ntitle: Leading Blank\ndescription: Starts with leading blank lines.\ndraft: false\n---\n\nLeading blank body.\n',
  );
  await writeFile(
    join(work, 'src', 'content', 'guides', 'closing-spaces.md'),
    '---\ntitle: Closing Spaces\ndescription: Trailing spaces after closing YAML fence.\nslug: closing-spaces\ndraft: false\n---  \n\nClosing spaces body.\n',
  );
  await writeFile(
    join(work, 'src', 'content', 'guides', 'section', 'Sub Page', 'index.md'),
    '---\ntitle: Sub Page\ndescription: Nested index file.\ndraft: false\n---\n\nNested index body.\n',
  );
  await writeFile(
    join(work, 'src', 'content', 'guides', 'nested-index.md'),
    '---\ntitle: Draft Only\ndescription: Draft excluded.\ndraft: true\n---\n\nDraft body.\n',
  );

  await writeFile(
    join(work, 'src', 'catalog.mjs'),
    `import { buildDocumentCatalog, buildNavigation, documentSchema, normalizeDocument } from ${JSON.stringify(contentUrl)};
export const COLLECTIONS = ['guides'];
export const schema = documentSchema();
export const site = {
  name: 'Astro Parity Test',
  tagline: 'Verifies Astro glob loader IDs.',
  description: 'Verifies Astro glob loader IDs.',
  site: 'https://docs.example.test',
  base: '/',
  author: 'Test',
  lang: 'en',
  contentLicense: {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    summary: ['Licensed under CC BY 4.0.'],
  },
};
export function buildCatalog(entries) {
  return buildDocumentCatalog({
    site: site.site,
    base: site.base,
    collections: [{ collection: 'guides', documents: entries.guides.map((e) => normalizeDocument('guides', e)) }],
    resolvePath: (doc) => \`/guides/\${doc.id}/\`,
  });
}
export const buildNavigationTree = (catalog) =>
  buildNavigation(catalog, [
    { kind: 'document', collection: 'guides', id: 'named-route' },
    { kind: 'document', collection: 'guides', id: 'getting-started' },
    { kind: 'document', collection: 'guides', id: 'math' },
    { kind: 'document', collection: 'guides', id: 'bom-route' },
    { kind: 'document', collection: 'guides', id: 'leading-blank' },
    { kind: 'document', collection: 'guides', id: 'closing-spaces' },
    { kind: 'document', collection: 'guides', id: 'section/sub-page' },
  ]);
`,
  );

  await writeFile(
    join(work, 'src', 'content.config.ts'),
    `import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { schema } from './catalog.mjs';
export const collections = {
  guides: defineCollection({
    loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/guides' }),
    schema,
  }),
};
`,
  );

  await writeFile(
    join(work, 'src', 'pages', 'guides', '[...id].astro'),
    `---
import { getCollection } from 'astro:content';
import { publishedDocuments } from ${JSON.stringify(contentUrl)};
import { buildCatalog, site } from '../../catalog.mjs';
export async function getStaticPaths() {
  const guides = await getCollection('guides');
  const catalog = buildCatalog({ guides });
  return publishedDocuments(catalog).map((entry) => ({
    params: { id: entry.document.id },
    props: { entry },
  }));
}
const { entry } = Astro.props;
const canonical = new URL(entry.path, site.site).href;
---
<!doctype html>
<html lang="en">
  <head>
    <link rel="canonical" href={canonical} />
    <script type="application/ld+json" set:html={JSON.stringify({ '@type': 'TechArticle' })} />
  </head>
  <body>
    <article data-authored-content>
      <h1>{entry.document.title}</h1>
      <p>{entry.document.body}</p>
    </article>
  </body>
</html>
`,
  );

  await writeFile(
    join(work, 'src', 'pages', 'llms.txt.ts'),
    `import { getCollection } from 'astro:content';
import { renderDocumentLlmsIndex } from ${JSON.stringify(surfacesUrl)};
import { buildCatalog, site } from '../catalog.mjs';
export async function GET() {
  const guides = await getCollection('guides');
  const catalog = buildCatalog({ guides });
  return renderDocumentLlmsIndex({ site, catalog });
}
`,
  );

  await writeFile(
    join(work, 'manifold.verify.mjs'),
    `import { COLLECTIONS, schema, buildCatalog, buildNavigationTree } from './src/catalog.mjs';
export default {
  collections: COLLECTIONS,
  schema,
  buildCatalog,
  buildNavigation: buildNavigationTree,
  components: {},
  fixedSurfaces: ['llms.txt'],
};
`,
  );

  await writeFile(
    join(work, 'astro.config.mjs'),
    `import { defineConfig } from 'astro/config';
export default defineConfig({ site: 'https://docs.example.test', output: 'static' });
`,
  );
  await symlink(join(PKG_ROOT, 'node_modules'), join(work, 'node_modules'));

  const astroBin = join(PKG_ROOT, 'node_modules', '.bin', 'astro');
  const built = spawnSync(astroBin, ['build', '--silent'], { cwd: work, encoding: 'utf8' });
  assert.equal(built.status, 0, built.stderr || built.stdout);

  const cli = runCli(['verify', '--root', work], work);
  assert.equal(cli.status, 0, cli.stderr);
  assert.match(cli.stdout, /7 published documents, 1 draft\(s\) absent/);
});

test('strict verifyDocumentSite gates llms-full.txt assertions on fixedSurfaces declaration', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'manifold-strict-surfaces-'));
  t.after(() => rm(work, { recursive: true, force: true }));

  await writeIsolatedSite(work, {
    base: '/',
    extraBody:
      '<figure data-component="Diagram"><img src="/diagrams/flow.svg" alt="Flow alt" aria-describedby="d1" /><figcaption>Flow cap</figcaption><p id="d1">Flow desc</p></figure>',
    extraFiles: {
      'diagrams/flow.svg': CLEAN_SVG,
    },
  });
  await writeFile(join(work, 'dist', 'guide', 'custom-slug.md'), 'Hello guide.\n<Diagram src="/diagrams/flow.svg" />\n');

  const schema = documentSchema();
  const entries = await loadMarkdownCollections({ root: work, collections: ['guides'], schema });
  const baseConfig = {
    collections: ['guides'],
    schema,
    buildCatalog: (loaded) =>
      buildDocumentCatalog({
        site: 'https://docs.example.test',
        collections: [{ collection: 'guides', documents: loaded.guides.map((e) => normalizeDocument('guides', e)) }],
        resolvePath: (doc) => (doc.id === 'custom' ? '/guide/custom-slug/' : `/guide/${doc.id}/`),
        resolveSource: (doc) => ({ path: doc.id === 'custom' ? `/guide/custom-slug${doc.sourceFormat}` : `/guide/${doc.id}${doc.sourceFormat}`, body: doc.body }),
      }),
    buildNavigation: (catalog) => buildNavigation(catalog, [{ kind: 'document', collection: 'guides', id: 'custom' }]),
    components: {
      Diagram: {
        textFallback: ({ caption }) => `[diagram: ${caption}]`,
        htmlFallback: null,
        feedElement: 'figure',
      },
    },
    diagrams: {
      'guides/custom': [{ src: '/diagrams/flow.svg', alt: 'Flow alt', caption: 'Flow cap', description: 'Flow desc' }],
    },
  };

  // 1. With fixedSurfaces: [] (llms-full.txt disabled), strict diagram verification passes even without llms-full.txt.
  await rm(join(work, 'dist', 'llms-full.txt'), { force: true });
  const disabled = await verifyDocumentSite({ ...baseConfig, fixedSurfaces: [] }, { root: work, entries });
  assert.deepEqual(disabled.findings, []);

  // 2. With llms-full.txt declared in fixedSurfaces but missing on disk, both missing surface and missing diagram source fail.
  const enabledMissing = await verifyDocumentSite({ ...baseConfig, fixedSurfaces: ['llms-full.txt'] }, { root: work, entries });
  assert.ok(enabledMissing.findings.some((f) => f.guideline === 'Surfaces' && f.where === 'llms-full.txt'));
  assert.ok(enabledMissing.findings.some((f) => f.guideline === 'Diagrams (sources)' && /llms-full\.txt/.test(f.detail)));

  // 3. With llms-full.txt present but missing the expected fallback text, Diagrams (sources) fails.
  await writeFile(join(work, 'dist', 'llms-full.txt'), '# Docs\nNo diagram fallback here.\n');
  const enabledWrong = await verifyDocumentSite({ ...baseConfig, fixedSurfaces: ['llms-full.txt'] }, { root: work, entries });
  assert.ok(enabledWrong.findings.some((f) => f.guideline === 'Diagrams (sources)' && /llms-full\.txt/.test(f.detail)));

  // 4. With llms-full.txt present and containing the expected fallback text, verification passes.
  await writeFile(join(work, 'dist', 'llms-full.txt'), '# Docs\n[diagram: Flow cap]\n');
  const enabledValid = await verifyDocumentSite({ ...baseConfig, fixedSurfaces: ['llms-full.txt'] }, { root: work, entries });
  assert.deepEqual(enabledValid.findings, []);
});
