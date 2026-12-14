import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'htmlparser2';
import { diagramFindings } from '@maquinista-dev/manifold/tools';
import { pageStatesLicence } from '@maquinista-dev/manifold/verify';
import { compareVariantBuilds, readBuild } from '../lib/compare-builds.mjs';
import { makeWorkRoot, packManifold, runConsumerSteps, runPackedConsumer } from '../lib/packed-consumer.mjs';
import { cssUrls, layoutFindings, prefixedBuildFindings } from '../lib/site-prefix.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ORIGIN = 'https://docs.example';
const PREFIX = '/kestrel';
const LICENSE_URL = 'https://creativecommons.org/licenses/by/4.0/';
const EXTERNAL_RESOURCE_URL = 'https://spec.example/v1/schema';
const LOCAL_RESOURCE_PATH = '/downloads/guide.json';
const DIAGRAM_PATH = '/diagrams/flow.svg';
const NESTED_DIAGRAM_PATH = '/diagrams/nested/flow.svg';

const STRICT_WORKSPACE = [
  'strictPeerDependencies: true',
  'autoInstallPeers: false',
  'resolvePeersFromWorkspaceRoot: false',
  'engineStrict: true',
  'enablePrePostScripts: true',
  'nodeLinker: isolated',
  'hoist: false',
  'strictDepBuilds: true',
  'allowBuilds: {}',
  '',
].join('\n');

const SIMPLE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40" width="120" height="40"><rect width="120" height="40" fill="#eef" /><text x="12" y="25" font-family="sans-serif" font-size="14">Flow</text></svg>\n`;

function collectElements(node, predicate, out = []) {
  if (!node) return out;
  // htmlparser2 assigns type 'script' and 'style' to <script> and <style> elements
  // rather than 'tag', so visit all three element node types.
  if ((node.type === 'tag' || node.type === 'script' || node.type === 'style') && predicate(node)) out.push(node);
  for (const child of node.children ?? []) collectElements(child, predicate, out);
  return out;
}

function elementText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.data ?? '';
  return (node.children ?? []).map(elementText).join('');
}

function assertZeroRemoteFetches(files, label) {
  const decoder = new TextDecoder();
  for (const [path, bytes] of files) {
    if (path.endsWith('.html')) {
      const doc = parseDocument(decoder.decode(bytes));
      for (const el of collectElements(doc, (n) => ['link', 'script', 'img'].includes(n.name))) {
        if (el.name === 'link') {
          const rel = (el.attribs.rel ?? '').toLowerCase();
          if (rel === 'canonical' || rel === 'alternate') continue;
          const href = el.attribs.href ?? '';
          assert.ok(!/^(?:https?:)?\/\//i.test(href), `${label} ${path}: remote <link href="${href}">`);
        } else if (el.name === 'script') {
          const src = el.attribs.src ?? '';
          assert.ok(!/^(?:https?:)?\/\//i.test(src), `${label} ${path}: remote <script src="${src}">`);
        } else if (el.name === 'img') {
          const src = el.attribs.src ?? '';
          assert.ok(!/^(?:https?:)?\/\//i.test(src), `${label} ${path}: remote <img src="${src}">`);
        }
      }
      for (const el of collectElements(doc, (n) => typeof n.attribs?.style === 'string')) {
        for (const url of cssUrls(el.attribs.style, { attribute: true })) {
          assert.ok(!/^(?:https?:)?\/\//i.test(url.trim()), `${label} ${path}: remote URL "${url}" in style attribute`);
        }
      }
      for (const style of collectElements(doc, (n) => n.name === 'style')) {
        const text = elementText(style);
        for (const url of cssUrls(text)) {
          assert.ok(!/^(?:https?:)?\/\//i.test(url.trim()), `${label} ${path}: remote URL "${url}" in <style>`);
        }
      }
    } else if (path.endsWith('.css')) {
      const css = decoder.decode(bytes);
      for (const url of cssUrls(css)) {
        assert.ok(!/^(?:https?:)?\/\//i.test(url.trim()), `${label} ${path}: remote URL "${url}" in CSS`);
      }
    }
  }
}

async function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }
}

async function createThemeConsumerFixture(dir) {
  const pins = JSON.parse(await readFile(join(REPO_ROOT, 'packages', 'engine', 'consumer-pins.json'), 'utf8'));
  const rootPkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8'));
  await writeFiles(dir, {
    'pnpm-workspace.yaml': STRICT_WORKSPACE,
    'package.json': `${JSON.stringify({
      name: 'packed-theme-fixture',
      version: '0.0.0',
      private: true,
      type: 'module',
      engines: rootPkg.engines,
      packageManager: pins.resolver,
      dependencies: {
        '@astrojs/mdx': pins.proven['@astrojs/mdx'],
        '@maquinista-dev/manifold': pins.manifold,
        '@mdx-js/mdx': pins.peers['@mdx-js/mdx'],
        astro: pins.peers.astro,
        'remark-math': pins.peers['remark-math'],
      },
      devDependencies: {
        '@astrojs/check': rootPkg.devDependencies['@astrojs/check'],
        typescript: rootPkg.devDependencies.typescript,
      },
      scripts: {
        check: 'astro check',
        build: 'astro build',
      },
    }, null, 2)}\n`,
    'tsconfig.json': `${JSON.stringify({
      extends: 'astro/tsconfigs/strict',
      include: ['.astro/types.d.ts', 'src/**/*'],
      compilerOptions: {
        paths: {
          '@theme/*': ['./node_modules/@maquinista-dev/manifold/themes/ledger/*'],
        },
      },
    }, null, 2)}\n`,
    'astro.config.mjs': `import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';

const base = process.env.SITE_BASE || '/';
const outDir = process.env.SITE_OUT_DIR || 'dist';
const variant = process.env.THEME_VARIANT === 'harbor' ? 'harbor' : 'ledger';

export default defineConfig({
  site: ${JSON.stringify(ORIGIN)},
  base,
  outDir,
  build: { inlineStylesheets: 'never' },
  integrations: [mdx()],
  vite: {
    resolve: {
      alias: {
        '@theme': \`@maquinista-dev/manifold/themes/\${variant}\`,
      },
    },
  },
});
`,
    'public/diagrams/flow.svg': SIMPLE_SVG,
    'public/diagrams/nested/flow.svg': SIMPLE_SVG,
    'public/downloads/guide.json': '{"ok":true}\n',
    'src/assets/sample.svg': SIMPLE_SVG,
    'src/site.ts': `import {
  buildDocumentCatalog,
  buildNavigation,
  findDocument,
  joinBase,
  normalizeBase,
  normalizeDocument,
  type PublishedDocument,
  type StaticResource,
} from '@maquinista-dev/manifold/content';
import { buildDocumentDiscovery, composePageTitle } from '@maquinista-dev/manifold/metadata';
import type { DocumentPage, Landing, PageHead } from '@maquinista-dev/manifold/themes';
import type { PublishingSite } from '@maquinista-dev/manifold/surfaces';

const env = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const base = normalizeBase(env.SITE_BASE);

export const SITE: PublishingSite = {
  site: ${JSON.stringify(ORIGIN)},
  base,
  title: 'Theme Proof',
  description: 'Isolated proof of packaged ledger and harbor themes.',
  lang: 'en',
  contentLicense: {
    name: 'CC BY 4.0',
    url: ${JSON.stringify(LICENSE_URL)},
    summary: ['Documentation is licensed under CC BY 4.0.'],
  },
};

export const LANDING: Landing = {
  title: 'Theme Proof',
  description: SITE.description,
  eyebrow: 'Documentation',
  headline: 'Packaged themes without boilerplate',
  lede: 'Self-hosted typography, accessible markup, and prefix-safe URLs.',
  // Same-origin network-path URL with repeated leading slash — theme must prefix it under base.
  primary: { label: 'Read the guide', href: '//docs.example//guides/intro/' },
  // Site-root link with dot segments — theme must resolve against site root before prefixing.
  secondary: { label: 'Head check', href: '/archive/../../head-only/' },
  install: {
    label: 'Install',
    command: 'pnpm add @maquinista-dev/manifold',
    note: 'Verified archive install.',
  },
  features: [
    { title: 'Self-hosted', body: 'All fonts ship inside the package archive.' },
    { title: 'Prefix-safe', body: 'Same-origin links carry base while external URLs stay verbatim.' },
  ],
  closing: {
    heading: 'Next steps',
    body: 'Start with the introduction.',
    link: { label: 'External mirror', href: '//spec.example/mirror/' },
  },
};

// Strict consumer read check: preserves the original Landing string fields.
export const LANDING_REQUIRED_STRINGS: string[] = [
  LANDING.install.label,
  LANDING.closing.heading,
  LANDING.closing.body,
];

const RESOURCES: StaticResource[] = [
  {
    kind: 'local',
    id: 'local-guide',
    path: ${JSON.stringify(LOCAL_RESOURCE_PATH)},
    mediaType: 'application/json',
    title: 'Local guide JSON',
  },
  {
    kind: 'external',
    id: 'external-spec',
    url: ${JSON.stringify(EXTERNAL_RESOURCE_URL)},
    mediaType: 'text/html',
    title: 'External specification',
  },
];

const rawDocs = [
  normalizeDocument('guides', {
    id: 'intro',
    filePath: 'src/content/guides/intro.mdx',
    body: 'Intro body.',
    data: {
      title: 'Introduction',
      description: 'First document page.',
      updatedDate: new Date('2026-01-02T00:00:00Z'),
      draft: false,
    },
  }),
  normalizeDocument('guides', {
    id: 'reference',
    filePath: 'src/content/guides/reference.md',
    body: 'Reference body.',
    data: {
      title: 'Reference',
      description: 'Second document page.',
      draft: false,
    },
  }),
];

export const CATALOG = buildDocumentCatalog({
  site: SITE.site,
  base: SITE.base,
  collections: [{ collection: 'guides', documents: rawDocs }],
  resolvePath: (doc) => \`/\${doc.collection}/\${doc.id}/\`,
  resolveSource: (doc) => ({ path: \`/\${doc.collection}/\${doc.id}\${doc.sourceFormat}\`, body: doc.body }),
  resources: RESOURCES,
  resolveResources: (doc) => (doc.id === 'intro' ? ['local-guide', 'external-spec'] : []),
});

export const NAVIGATION = buildNavigation(CATALOG, [
  {
    kind: 'group',
    label: 'Guides',
    children: [
      { kind: 'document', collection: 'guides', id: 'intro' },
      { kind: 'document', collection: 'guides', id: 'reference' },
    ],
  },
]);

export function landingHead(): PageHead {
  return {
    documentTitle: SITE.title,
    description: LANDING.description,
    discovery: buildDocumentDiscovery({
      page: {
        url: new URL(joinBase(SITE.base, '/'), SITE.site),
        title: '',
        description: LANDING.description,
      },
      structuredData: {
        type: 'WebPage',
        document: { title: LANDING.title, description: LANDING.description },
      },
      site: SITE,
    }),
  };
}

export function introPage(): DocumentPage<PublishedDocument> {
  const entry = findDocument(CATALOG, { collection: 'guides', id: 'intro' })!;
  const nextEntry = findDocument(CATALOG, { collection: 'guides', id: 'reference' })!;
  return {
    head: {
      documentTitle: composePageTitle(entry.document.title, SITE.title),
      description: entry.document.description,
      discovery: buildDocumentDiscovery({
        page: {
          url: new URL(joinBase(SITE.base, entry.path), SITE.site),
          title: entry.document.title,
          description: entry.document.description,
        },
        structuredData: {
          type: 'TechArticle',
          document: entry.document,
        },
        site: SITE,
      }),
    },
    site: SITE,
    title: entry.document.title,
    description: entry.document.description,
    collectionTitle: 'Guides',
    updated: '2026-01-02',
    path: entry.path,
    navigation: NAVIGATION.items,
    breadcrumbs: [{ kind: 'group', label: 'Guides' }, { kind: 'document', label: entry.document.title, href: entry.path }],
    next: { label: nextEntry.document.title, href: nextEntry.path },
    toc: [{ depth: 2, id: 'overview', text: 'Overview', children: [] }],
    resources: entry.resources.map((r) =>
      r.kind === 'local'
        ? { label: r.title ?? r.id, href: r.path, mediaType: r.mediaType, external: false }
        : { label: r.title ?? r.id, href: r.url, mediaType: r.mediaType, external: true },
    ),
    related: [
      { label: nextEntry.document.title, href: nextEntry.path },
      { label: 'Already prefixed reference', href: joinBase(SITE.base, nextEntry.path) },
      { label: 'Sibling prefix path', href: '/kestrel-other/' },
      { label: 'Head check', href: ' //docs.example/head-only/' },
      { label: 'Double-slash dot link', href: '/guides/..//reference/' },
    ],
    sourceHref: entry.source?.path,
  };
}
`,
    'src/theme.ts': `import Landing from '@theme/Landing.astro';
import DocumentLayout from '@theme/DocumentLayout.astro';
import Note from '@theme/Note.astro';
import Diagram from '@theme/Diagram.astro';
import Figure from '@theme/Figure.astro';

export const theme = { Landing, DocumentLayout, Note, Diagram, Figure };
`,
    'src/content/article.mdx': `import sampleSvg from '../assets/sample.svg';

## Overview

Packaged theme content must stay identical across variants.

## Diagram Flow Description

## Manifold Diagram Flow Description

<Note title="Important" note="Authored note words stay verbatim." />

<Diagram
  src=${JSON.stringify(DIAGRAM_PATH)}
  alt="Primary flow diagram"
  caption="Primary flow"
  description="First diagram description for the top-level flow."
/>

<Diagram
  src=${JSON.stringify(NESTED_DIAGRAM_PATH)}
  alt="Nested flow diagram"
  caption="Nested flow"
  description="Second diagram description with the same filename in a nested folder."
/>

<Diagram
  src=${JSON.stringify(DIAGRAM_PATH)}
  alt="Repeated flow diagram"
  caption="Repeated flow"
  description="Third diagram description reusing the top-level SVG."
/>

<Figure
  src={sampleSvg}
  alt="Local sample graphic"
  caption="Local figure caption"
/>
`,
    'src/pages/index.astro': `---
import { LANDING, SITE, landingHead } from '../site.ts';
import { theme } from '../theme.ts';
const { Landing } = theme;
---
<Landing head={landingHead()} landing={LANDING} site={SITE} />
`,
    'src/pages/guides/intro.astro': `---
import { introPage } from '../../site.ts';
import { theme } from '../../theme.ts';
import Article from '../../content/article.mdx';

const { DocumentLayout, Note, Diagram, Figure } = theme;
---
<DocumentLayout page={introPage()}>
  <Article components={{ Note, Diagram, Figure }} />
</DocumentLayout>
`,
    'src/pages/guides/reference.astro': `---
import { introPage } from '../../site.ts';
import { theme } from '../../theme.ts';
const { DocumentLayout } = theme;
const page = { ...introPage(), title: 'Reference', path: '/guides/reference/', next: undefined };
---
<DocumentLayout page={page}>
  <h2 id="overview">Overview</h2>
  <p>Reference target page.</p>
</DocumentLayout>
`,
    'src/pages/guides/intro.mdx.ts': `export function GET() {
  return new Response('Intro body.\\n', { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
}
`,
    'src/pages/head-only.astro': `---
import Head from '@maquinista-dev/manifold/themes/Head.astro';
import { SITE, landingHead } from '../site.ts';
---
<!doctype html>
<html lang={SITE.lang}>
  <head><Head head={landingHead()} /></head>
  <body><p>Head export works standalone.</p></body>
</html>
`,
  });
}

test('remote-fetch scanner rejects remote scripts, inline style font URLs, remote stylesheets, and CSS URLs', () => {
  const enc = (text) => new TextEncoder().encode(text);
  assert.throws(
    () => assertZeroRemoteFetches(new Map([['index.html', enc('<html><head><script src="https://cdn.example/app.js"></script></head></html>')]]), 'ctrl'),
    /remote <script/,
  );
  assert.throws(
    () => assertZeroRemoteFetches(new Map([['index.html', enc('<html><head><style>@font-face{src:url(https://fonts.example/a.woff2)}</style></head></html>')]]), 'ctrl'),
    /remote URL .* in <style>/,
  );
  assert.throws(
    () => assertZeroRemoteFetches(new Map([['index.html', enc('<html><head><link rel="stylesheet" href="https://cdn.example/t.css"></head></html>')]]), 'ctrl'),
    /remote <link/,
  );
  assert.throws(
    () => assertZeroRemoteFetches(new Map([['index.html', enc('<html><body><div style="background:url(https://cdn.example/bg.png)"></div></body></html>')]]), 'ctrl'),
    /remote URL .* in style attribute/,
  );
  assert.throws(
    () => assertZeroRemoteFetches(new Map([['_astro/theme.css', enc('@font-face{src:url(https://fonts.example/a.woff2)}')]]), 'ctrl'),
    /remote URL .* in CSS/,
  );
  assert.throws(
    () => assertZeroRemoteFetches(new Map([['_astro/theme.css', enc('.hero { background-image: image-set("https://cdn.example/hero.png" 1x); }')]]), 'ctrl'),
    /remote URL .* in CSS/,
  );
  assert.throws(
    () => assertZeroRemoteFetches(new Map([['index.html', enc('<html><head><style>.hero { background-image: image-set("https://cdn.example/hero.png" 1x); }</style></head></html>')]]), 'ctrl'),
    /remote URL .* in <style>/,
  );
});

test('packaged ledger and harbor themes build cleanly from the packed tarball at / and /kestrel', async (t) => {
  const work = await makeWorkRoot('manifold-packed-themes-');
  t.after(() => rm(work, { recursive: true, force: true }));

  const artifact = await packManifold({ repoRoot: REPO_ROOT, destination: join(work, 'pack') });
  const source = join(work, 'source');
  await createThemeConsumerFixture(source);

  const installResult = await runPackedConsumer({
    source,
    artifact,
    repoRoot: REPO_ROOT,
    workRoot: work,
    name: 'consumer',
    subpaths: ['content', 'metadata', 'render', 'surfaces', 'themes', 'verify'],
    steps: [
      { name: 'astro check', command: ['pnpm', 'run', 'check'] },
      { name: 'build ledger /', command: ['pnpm', 'run', 'build'], env: { THEME_VARIANT: 'ledger', SITE_BASE: '/', SITE_OUT_DIR: 'dist-ledger-root' } },
      { name: 'build harbor /', command: ['pnpm', 'run', 'build'], env: { THEME_VARIANT: 'harbor', SITE_BASE: '/', SITE_OUT_DIR: 'dist-harbor-root' } },
    ],
  });
  assert.equal(installResult.failed, undefined, `root steps failed (${installResult.failed?.name}):\n${installResult.failed?.output}`);

  const prefixedSteps = await runConsumerSteps(
    installResult.dir,
    [
      { name: 'build ledger /kestrel', command: ['pnpm', 'run', 'build'], env: { THEME_VARIANT: 'ledger', SITE_OUT_DIR: 'dist-ledger-prefixed' } },
      { name: 'build harbor /kestrel', command: ['pnpm', 'run', 'build'], env: { THEME_VARIANT: 'harbor', SITE_OUT_DIR: 'dist-harbor-prefixed' } },
    ],
    { repoRoot: REPO_ROOT, base: { variable: 'SITE_BASE', value: PREFIX } },
  );
  assert.equal(prefixedSteps.failed, undefined, `prefixed steps failed (${prefixedSteps.failed?.name}):\n${prefixedSteps.failed?.output}`);

  const [ledgerRoot, harborRoot, ledgerPrefixed, harborPrefixed] = await Promise.all([
    readBuild(join(installResult.dir, 'dist-ledger-root')),
    readBuild(join(installResult.dir, 'dist-harbor-root')),
    readBuild(join(installResult.dir, 'dist-ledger-prefixed')),
    readBuild(join(installResult.dir, 'dist-harbor-prefixed')),
  ]);

  // 1. Self-hosted woff2 fonts emitted locally with zero remote fetches.
  for (const [label, build, expectedFonts] of [
    ['ledger /', ledgerRoot, 5],
    ['harbor /', harborRoot, 6],
    ['ledger /kestrel', ledgerPrefixed, 5],
    ['harbor /kestrel', harborPrefixed, 6],
  ]) {
    const fonts = [...build.keys()].filter((p) => p.startsWith('_astro/') && p.endsWith('.woff2'));
    assert.equal(fonts.length, expectedFonts, `${label}: expected ${expectedFonts} self-hosted woff2 fonts, got ${fonts.length} (${fonts.join(', ')})`);
    assertZeroRemoteFetches(build, label);
  }

  // 2. Standalone Head.astro export emits identical canonical/OG/JSON-LD metadata across variants,
  //    while themed pages agree on content/<head> and differ in presentation between ledger and harbor.
  const withoutHeadOnly = (build) => new Map([...build.entries()].filter(([path]) => path !== 'head-only/index.html'));
  assert.ok(ledgerRoot.get('head-only/index.html')?.equals(harborRoot.get('head-only/index.html')), 'Head.astro standalone page should emit identical bytes');
  assert.ok(ledgerPrefixed.get('head-only/index.html')?.equals(harborPrefixed.get('head-only/index.html')), 'Head.astro standalone page at /kestrel should emit identical bytes');
  const headOnlyPrefixedHtml = new TextDecoder().decode(ledgerPrefixed.get('head-only/index.html'));
  assert.match(headOnlyPrefixedHtml, new RegExp(`rel="canonical" href="${ORIGIN}${PREFIX}/"`));
  assert.match(headOnlyPrefixedHtml, /application\/ld\+json/);
  assert.deepEqual(compareVariantBuilds(withoutHeadOnly(ledgerRoot), withoutHeadOnly(harborRoot), ['ledger', 'harbor']), []);
  assert.deepEqual(compareVariantBuilds(withoutHeadOnly(ledgerPrefixed), withoutHeadOnly(harborPrefixed), ['ledger /kestrel', 'harbor /kestrel']), []);

  // 3. Multiple diagrams (including same-basename nested SVG and repeated SVG) each get a unique
  //    aria-describedby target resolving to their own visible description and pass diagramFindings.
  const decoder = new TextDecoder();
  for (const [label, distDir, build, base] of [
    ['ledger /', join(installResult.dir, 'dist-ledger-root'), ledgerRoot, '/'],
    ['harbor /', join(installResult.dir, 'dist-harbor-root'), harborRoot, '/'],
    ['ledger /kestrel', join(installResult.dir, 'dist-ledger-prefixed'), ledgerPrefixed, PREFIX],
    ['harbor /kestrel', join(installResult.dir, 'dist-harbor-prefixed'), harborPrefixed, PREFIX],
  ]) {
    const introHtml = decoder.decode(build.get('guides/intro/index.html'));
    const doc = parseDocument(introHtml);
    const articles = collectElements(doc, (n) => n.name === 'article' && Object.hasOwn(n.attribs, 'data-authored-content'));
    assert.equal(articles.length, 1, `${label}: expected single <article data-authored-content>`);
    assert.equal(collectElements(articles[0], (n) => n.name === 'svg').length, 0, `${label}: SVG must not be inlined inside <article>`);

    const prefix = base === '/' ? '' : base;
    const expectedDiagrams = [
      { src: `${prefix}${DIAGRAM_PATH}`, alt: 'Primary flow diagram', desc: 'First diagram description for the top-level flow.' },
      { src: `${prefix}${NESTED_DIAGRAM_PATH}`, alt: 'Nested flow diagram', desc: 'Second diagram description with the same filename in a nested folder.' },
      { src: `${prefix}${DIAGRAM_PATH}`, alt: 'Repeated flow diagram', desc: 'Third diagram description reusing the top-level SVG.' },
    ];
    const diagramFigures = collectElements(articles[0], (n) => n.name === 'figure' && n.attribs['data-component'] === 'Diagram');
    assert.equal(diagramFigures.length, 3, `${label}: expected 3 rendered <Diagram> figures`);
    const seenIds = new Set();
    for (let i = 0; i < expectedDiagrams.length; i += 1) {
      const img = collectElements(diagramFigures[i], (n) => n.name === 'img')[0];
      assert.ok(img, `${label}: diagram ${i} missing <img>`);
      assert.equal(img.attribs.src, expectedDiagrams[i].src, `${label}: diagram ${i} src mismatch`);
      assert.equal(img.attribs.alt, expectedDiagrams[i].alt, `${label}: diagram ${i} alt mismatch`);
      const targetId = img.attribs['aria-describedby'];
      assert.ok(targetId && !seenIds.has(targetId), `${label}: duplicate or missing aria-describedby "${targetId}"`);
      seenIds.add(targetId);
      const targets = collectElements(doc, (n) => n.attribs?.id === targetId);
      assert.equal(targets.length, 1, `${label}: expected exactly one element with id="${targetId}", found ${targets.length}`);
      assert.equal(elementText(targets[0]).trim(), expectedDiagrams[i].desc, `${label}: description mismatch for id="${targetId}"`);
    }

    const diagResult = diagramFindings({
      where: `${label} guides/intro/index.html`,
      html: introHtml,
      asset: (src) => {
        const rel = base === '/' ? src.replace(/^\//, '') : src.slice(base.length + 1);
        const bytes = build.get(rel);
        return bytes ? decoder.decode(bytes) : undefined;
      },
      skip: ['machine'],
    });
    assert.deepEqual(diagResult, [], `${label}: diagramFindings reported unexpected findings:\n${JSON.stringify(diagResult, null, 2)}`);
  }

  // 4. Under /kestrel: layout matches root, every same-origin URL (including absolute same-origin links)
  //    stays under /kestrel, AND external links (contentLicense.url + external catalog StaticResource)
  //    remain verbatim https://...
  for (const [label, rootBuild, prefixedBuild] of [
    ['ledger', ledgerRoot, ledgerPrefixed],
    ['harbor', harborRoot, harborPrefixed],
  ]) {
    assert.deepEqual(layoutFindings(rootBuild, prefixedBuild, PREFIX), [], `${label}: prefixed layout diverged from root`);
    const scan = prefixedBuildFindings(prefixedBuild, { origin: ORIGIN, base: PREFIX, surfaces: [] });
    assert.deepEqual(scan.findings, [], `${label}: same-origin URLs escaped ${PREFIX}: ${scan.findings.join('\n')}`);
    assert.ok(scan.urls > 0, `${label}: expected non-zero scanned same-origin URLs`);

    for (const pagePath of ['index.html', 'guides/intro/index.html']) {
      const html = decoder.decode(prefixedBuild.get(pagePath));
      const text = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
      assert.deepEqual(
        pageStatesLicence({ markup: html, text }, `${label} ${pagePath}`, { name: 'CC BY 4.0', deed: LICENSE_URL }),
        [],
        `${label} ${pagePath}: expected pageStatesLicence to pass with rel="license"`,
      );
      const doc = parseDocument(html);
      const hrefs = collectElements(doc, (n) => n.name === 'a').map((a) => a.attribs.href);
      assert.ok(hrefs.includes(LICENSE_URL), `${label} ${pagePath}: expected verbatim external license URL ${LICENSE_URL}, got ${JSON.stringify(hrefs)}`);
      assert.ok(!hrefs.some((h) => h.includes(`${PREFIX}/${LICENSE_URL}`) || h.includes(`${PREFIX}${LICENSE_URL}`)), `${label} ${pagePath}: license URL was prefixed`);
      if (pagePath === 'index.html') {
        assert.ok(
          hrefs.includes(`//docs.example${PREFIX}//guides/intro/`),
          `${label} ${pagePath}: expected double-slash network-path same-origin link to be prefixed to //docs.example${PREFIX}//guides/intro/, got ${JSON.stringify(hrefs)}`,
        );
        const secondaryAnchor = collectElements(doc, (n) => n.name === 'a' && elementText(n).trim() === 'Head check')[0];
        assert.ok(secondaryAnchor, `${label} ${pagePath}: missing Head check anchor`);
        const resolvedSecondary = new URL(secondaryAnchor.attribs.href, `${ORIGIN}${PREFIX}/`);
        assert.equal(
          resolvedSecondary.pathname,
          `${PREFIX}/head-only/`,
          `${label} ${pagePath}: expected dot-segment landing link to resolve to ${PREFIX}/head-only/, got ${secondaryAnchor.attribs.href} -> ${resolvedSecondary.pathname}`,
        );
        assert.ok(
          hrefs.includes('//spec.example/mirror/'),
          `${label} ${pagePath}: expected external network-path link //spec.example/mirror/ verbatim, got ${JSON.stringify(hrefs)}`,
        );
      }
      if (pagePath === 'guides/intro/index.html') {
        const docHtml = decoder.decode(rootBuild.get('guides/intro/index.html'));
        const rootDoc = parseDocument(docHtml);
        const dotAnchor = collectElements(rootDoc, (n) => n.name === 'a' && elementText(n).trim() === 'Double-slash dot link')[0];
        assert.ok(dotAnchor, `${label} root guides/intro/index.html: missing Double-slash dot link`);
        const resolvedRootDot = new URL(dotAnchor.attribs.href, `${ORIGIN}/`);
        assert.equal(
          resolvedRootDot.href,
          new URL('/guides/..//reference/', `${ORIGIN}/`).href,
          `${label} root guides/intro/index.html: expected /guides/..//reference/ to stay on ${ORIGIN}, got ${dotAnchor.attribs.href} -> ${resolvedRootDot.href}`,
        );
        const prefDotAnchor = collectElements(doc, (n) => n.name === 'a' && elementText(n).trim() === 'Double-slash dot link')[0];
        assert.ok(prefDotAnchor, `${label} ${pagePath}: missing Double-slash dot link`);
        const resolvedPrefDot = new URL(prefDotAnchor.attribs.href, `${ORIGIN}${PREFIX}/`);
        assert.equal(
          resolvedPrefDot.href,
          `${ORIGIN}${PREFIX}//reference/`,
          `${label} ${pagePath}: expected /guides/..//reference/ under ${PREFIX} to resolve to ${ORIGIN}${PREFIX}//reference/, got ${prefDotAnchor.attribs.href} -> ${resolvedPrefDot.href}`,
        );
        const prefExistingAnchor = collectElements(doc, (n) => n.name === 'a' && elementText(n).trim() === 'Already prefixed reference')[0];
        assert.ok(prefExistingAnchor, `${label} ${pagePath}: missing Already prefixed reference link`);
        assert.equal(
          new URL(prefExistingAnchor.attribs.href, `${ORIGIN}${PREFIX}/`).pathname,
          `${PREFIX}/guides/reference/`,
          `${label} ${pagePath}: expected already-prefixed link not to double prefix, got ${prefExistingAnchor.attribs.href}`,
        );
        const siblingAnchor = collectElements(doc, (n) => n.name === 'a' && elementText(n).trim() === 'Sibling prefix path')[0];
        assert.ok(siblingAnchor, `${label} ${pagePath}: missing Sibling prefix path link`);
        assert.equal(
          new URL(siblingAnchor.attribs.href, `${ORIGIN}${PREFIX}/`).pathname,
          `${PREFIX}/kestrel-other/`,
          `${label} ${pagePath}: expected sibling path /kestrel-other/ to be prefixed to ${PREFIX}/kestrel-other/, got ${siblingAnchor.attribs.href}`,
        );
        assert.ok(
          hrefs.includes(`//docs.example${PREFIX}/head-only/`),
          `${label} ${pagePath}: expected leading-space network-path same-origin link to be prefixed to //docs.example${PREFIX}/head-only/, got ${JSON.stringify(hrefs)}`,
        );
        assert.ok(hrefs.includes(EXTERNAL_RESOURCE_URL), `${label} ${pagePath}: expected verbatim external StaticResource URL ${EXTERNAL_RESOURCE_URL}, got ${JSON.stringify(hrefs)}`);
        assert.ok(hrefs.includes(`${PREFIX}${LOCAL_RESOURCE_PATH}`), `${label} ${pagePath}: expected prefixed local StaticResource URL ${PREFIX}${LOCAL_RESOURCE_PATH}, got ${JSON.stringify(hrefs)}`);
      }
    }
  }
});
