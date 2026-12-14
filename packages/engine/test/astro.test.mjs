import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assertCatalogRouteCollisions,
  assertEntrySiteMatches,
  assertSetupRouteBoundaries,
  catalogPathToRestParam,
  catalogSourcePathToRestParam,
  classifyPagesFile,
  createDocumentPageProps,
  createLandingProps,
  createSurfaceHandlers,
  dynamicRouteMatchesTarget,
  expectedFixedSurfaces,
  manifoldDocs,
  resolveManifoldRoutes,
} from '@maquinista-dev/manifold/astro';
import {
  buildDocumentCatalog,
  buildNavigation,
  normalizeDocument,
} from '@maquinista-dev/manifold/content';

const SITE = {
  site: 'https://docs.example',
  base: '/',
  title: 'Docs Example',
  description: 'Unit test site.',
  lang: 'en',
  contentLicense: {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    summary: ['Licensed under CC BY 4.0.'],
  },
};

const COMPONENTS = {
  Callout: {
    textFallback: ({ title, body }) => `[callout${title ? `: ${title}` : ''}] ${body ?? ''}`.trim(),
    htmlFallback: null,
    feedElement: 'aside',
  },
};

function sampleSite(overrides = {}) {
  const docs = overrides.docs ?? [
    normalizeDocument('guides', {
      id: 'intro',
      filePath: 'src/content/guides/intro.mdx',
      body: 'Hello.\n\n<Callout title="Note" body="Registry text survives." />\n',
      data: { title: 'Intro', description: 'Intro page', draft: false },
    }),
    normalizeDocument('manual', {
      id: 'getting-started/installing',
      filePath: 'src/content/manual/getting-started/installing.md',
      body: 'Install instructions.\n',
      data: { title: 'Installing', description: 'Install page', draft: false },
    }),
  ];
  const byCollection = new Map();
  for (const doc of docs) {
    const list = byCollection.get(doc.collection) ?? [];
    list.push(doc);
    byCollection.set(doc.collection, list);
  }
  const site = overrides.site ?? SITE;
  const catalog = buildDocumentCatalog({
    site: site.site,
    base: site.base,
    collections: [...byCollection.entries()].map(([collection, documents]) => ({ collection, documents })),
    resolvePath: overrides.resolvePath ?? ((doc) => `/${doc.collection}/${doc.id}/`),
    resolveSource: overrides.resolveSource ?? ((doc) => ({ path: `/${doc.collection}/${doc.id}${doc.sourceFormat}`, body: doc.body })),
    resources: overrides.resources,
    resolveResources: overrides.resolveResources,
  });
  const navigation = buildNavigation(
    catalog,
    overrides.nav ?? docs.filter((d) => !d.draft).map((d) => ({ kind: 'document', collection: d.collection, id: d.id })),
  );
  return { catalog, navigation, site };
}

test('resolveManifoldRoutes and expectedFixedSurfaces handle omitted, false, empty, true, and selective modes', () => {
  for (const off of [undefined, false, {}]) {
    assert.deepEqual(resolveManifoldRoutes(off), {
      landing: false,
      documents: false,
      sources: false,
      llms: false,
      llmsFull: false,
      robots: false,
    });
    assert.deepEqual(expectedFixedSurfaces(off), []);
  }
  assert.deepEqual(resolveManifoldRoutes(true), {
    landing: true,
    documents: true,
    sources: true,
    llms: true,
    llmsFull: true,
    robots: true,
  });
  assert.deepEqual(expectedFixedSurfaces(true), ['index.html', 'llms.txt', 'llms-full.txt', 'robots.txt']);
  assert.deepEqual(expectedFixedSurfaces(true, { sitemap: true }), [
    'index.html',
    'llms.txt',
    'llms-full.txt',
    'robots.txt',
    'sitemap-index.xml',
    'sitemap-0.xml',
  ]);
  assert.deepEqual(expectedFixedSurfaces({ robots: true, llms: true }), ['llms.txt', 'robots.txt']);
});

test('catalogPathToRestParam and catalogSourcePathToRestParam support nested, single-segment, custom, and percent-encoded Unicode paths', () => {
  assert.equal(catalogPathToRestParam('/'), undefined);
  assert.equal(catalogPathToRestParam('/faq/'), 'faq');
  assert.equal(catalogPathToRestParam('/manual/getting-started/installing/'), 'manual/getting-started/installing');
  assert.equal(catalogPathToRestParam('/guide/custom-slug/'), 'guide/custom-slug');
  assert.equal(catalogPathToRestParam('/caf%C3%A9/'), 'café');
  assert.equal(catalogPathToRestParam('/manual/caf%C3%A9/intro/'), 'manual/café/intro');
  assert.equal(catalogSourcePathToRestParam('/guide/custom-slug.md', '.md'), 'guide/custom-slug');
  assert.equal(catalogSourcePathToRestParam('/guides/intro.mdx', '.mdx'), 'guides/intro');
  assert.equal(catalogSourcePathToRestParam('/caf%C3%A9.md', '.md'), 'café');
  assert.throws(() => catalogSourcePathToRestParam('/guides/intro.md', '.mdx'), /does not end with "\.mdx"/);
  assert.throws(() => catalogSourcePathToRestParam('/guide/.md', '.md'), /\/guide\/\.md.*empty filename stem/);
  assert.throws(() => catalogSourcePathToRestParam('/guide/.mdx', '.mdx'), /\/guide\/\.mdx.*empty filename stem/);
  assert.throws(() => catalogPathToRestParam('/cafe%CC%81/'), /\/cafe%CC%81\/.*NFC/);
  assert.throws(() => catalogSourcePathToRestParam('/cafe%CC%81.md', '.md'), /\/cafe%CC%81\.md.*NFC/);
  assert.throws(() => catalogPathToRestParam('/%E2%84%AB/'), /\/%E2%84%AB\/.*NFC/);
  assert.throws(() => catalogPathToRestParam('/caf%25C3%25A9/'), /\/caf%25C3%25A9\/.*literal "%"/);
  assert.throws(() => catalogSourcePathToRestParam('/caf%25C3%25A9.md', '.md'), /\/caf%25C3%25A9\.md.*literal "%"/);
  assert.throws(() => catalogPathToRestParam('/100%25/'), /\/100%25\/.*literal "%"/);
  assert.throws(() => catalogPathToRestParam('/404/'), /\/404\/.*404\.html/);
  assert.throws(() => catalogPathToRestParam('/500/'), /\/500\/.*500\.html/);
  assert.throws(() => catalogPathToRestParam('/3xx/'), /\/3xx\/.*3xx\.html/);
  assert.equal(catalogPathToRestParam('/errors/404/'), 'errors/404');
});

test('createSurfaceHandlers requires components and binds them into llms-full.txt', async () => {
  const { catalog, site } = sampleSite();
  assert.throws(() => createSurfaceHandlers({ loadSite: async () => ({ catalog }), site, components: null }), /requires `components`/);
  const handlers = createSurfaceHandlers({
    loadSite: async () => ({ catalog }),
    site,
    components: COMPONENTS,
    collectionTitles: { guides: 'Guides', manual: 'Manual' },
    robotsPreamble: ['Docs welcome.'],
  });
  const llmsFull = await (await handlers.llmsFull.GET()).text();
  assert.match(llmsFull, /\[callout: Note\] Registry text survives\./);
  const llms = await (await handlers.llms.GET()).text();
  assert.match(llms, /## Guides/);
  const robots = await handlers.robots.GET().text();
  assert.match(robots, /# Docs welcome\./);
  const mdPaths = await handlers.mdSource.getStaticPaths();
  assert.equal(mdPaths.length, 1);
  assert.equal(mdPaths[0].params.manifoldSource, 'manual/getting-started/installing');
  const mdRes = await handlers.mdSource.GET({ props: mdPaths[0].props });
  assert.equal(await mdRes.text(), 'Install instructions.\n');
});

test('createDocumentPageProps and createLandingProps produce shared theme contract props', () => {
  const { catalog, navigation, site } = sampleSite();
  const page = createDocumentPageProps({
    catalog,
    navigation,
    identity: { collection: 'guides', id: 'intro' },
    headings: [{ depth: 2, slug: 'section-one', text: 'Section One' }],
    site,
    collectionTitles: { guides: 'Guides' },
    schemaTypes: { guides: 'TechArticle' },
  });
  assert.equal(page.title, 'Intro');
  assert.equal(page.collectionTitle, 'Guides');
  assert.equal(page.toc.length, 1);
  assert.equal(page.sourceHref, '/guides/intro.mdx');
  assert.equal(page.next?.href, '/manual/getting-started/installing/');

  const landing = {
    title: 'Docs Example',
    description: site.description,
    headline: 'Headline',
    lede: 'Lede',
    primary: { label: 'Intro', href: '/guides/intro/' },
    secondary: { label: 'Install', href: '/manual/getting-started/installing/' },
    install: { label: 'Install', command: 'pnpm add @maquinista-dev/manifold' },
    features: [{ title: 'Fast', body: 'Static output.' }],
    closing: { heading: 'Read', body: 'Start here.', link: { label: 'Intro', href: '/guides/intro/' } },
  };
  const props = createLandingProps({ landing, site });
  assert.equal(props.site, site);
  assert.equal(props.head.discovery.canonical.href, 'https://docs.example/');
  assert.equal(props.head.documentTitle, 'Docs Example');
  assert.equal(props.head.discovery.openGraph.title, 'Docs Example');
});

test('createLandingProps deduplicates documentTitle and og:title on exact or em-dash site prefix only', () => {
  const { site } = sampleSite();
  const baseLanding = {
    description: site.description,
    headline: 'Headline',
    lede: 'Lede',
    primary: { label: 'Intro', href: '/guides/intro/' },
    secondary: { label: 'Install', href: '/manual/getting-started/installing/' },
    install: { label: 'Install', command: 'pnpm add @maquinista-dev/manifold' },
    features: [{ title: 'Fast', body: 'Static output.' }],
    closing: { heading: 'Read', body: 'Start here.', link: { label: 'Intro', href: '/guides/intro/' } },
  };
  const cases = [
    ['Docs Example', 'Docs Example'],
    ['  Docs Example  ', 'Docs Example'],
    ['Docs Example — Productive Engine', 'Docs Example — Productive Engine'],
    ['Docs Example Notes', 'Docs Example Notes — Docs Example'],
    ['Overview', 'Overview — Docs Example'],
  ];
  for (const [title, expected] of cases) {
    const props = createLandingProps({ landing: { ...baseLanding, title }, site });
    assert.equal(props.head.documentTitle, expected, `documentTitle for ${JSON.stringify(title)}`);
    assert.equal(props.head.discovery.openGraph.title, expected, `og:title for ${JSON.stringify(title)}`);
  }
});

test('classifyPagesFile and dynamicRouteMatchesTarget match Astro 7.4.1 page/endpoint extensions and index collapsing', () => {
  assert.deepEqual(classifyPagesFile('_partial.astro'), undefined);
  assert.deepEqual(classifyPagesFile('.hidden.astro'), undefined);
  assert.deepEqual(classifyPagesFile('[name].txt.mjs'), undefined);
  // .mdx is ignored unless active page extensions include it (i.e. @astrojs/mdx is registered).
  assert.deepEqual(classifyPagesFile('robots.txt.mdx'), undefined);
  assert.deepEqual(
    classifyPagesFile('robots.txt.mdx', ['.astro', '.html', '.md', '.mdx']),
    { type: 'static', route: { file: 'src/pages/robots.txt.mdx', kind: 'page', path: '/robots.txt/' } },
  );
  assert.deepEqual(classifyPagesFile('robots.txt.markdown'), { type: 'static', route: { file: 'src/pages/robots.txt.markdown', kind: 'page', path: '/robots.txt/' } });
  assert.deepEqual(classifyPagesFile('robots.txt/index.ts'), { type: 'static', route: { file: 'src/pages/robots.txt/index.ts', kind: 'file', path: '/robots.txt' } });
  assert.deepEqual(classifyPagesFile('index.ts'), { type: 'static', route: { file: 'src/pages/index.ts', kind: 'file', path: '/' } });
  assert.deepEqual(classifyPagesFile('[...slug]/index.ts'), { type: 'dynamic', route: { file: 'src/pages/[...slug]/index.ts', kind: 'file', pattern: '[...slug]' } });
  assert.deepEqual(classifyPagesFile('about.astro'), { type: 'static', route: { file: 'src/pages/about.astro', kind: 'page', path: '/about/' } });
  assert.deepEqual(classifyPagesFile('index.astro'), { type: 'static', route: { file: 'src/pages/index.astro', kind: 'page', path: '/' } });
  assert.deepEqual(classifyPagesFile('guide/custom.md.ts'), { type: 'static', route: { file: 'src/pages/guide/custom.md.ts', kind: 'file', path: '/guide/custom.md' } });

  const notesDyn = classifyPagesFile('notes/[slug].astro').route;
  assert.equal(dynamicRouteMatchesTarget(notesDyn, '/robots.txt'), false);
  assert.equal(dynamicRouteMatchesTarget(notesDyn, '/'), false);
  assert.equal(dynamicRouteMatchesTarget(notesDyn, '/index.html'), false);

  const txtDyn = classifyPagesFile('[name].txt.ts').route;
  assert.equal(dynamicRouteMatchesTarget(txtDyn, '/robots.txt'), true);
  assert.equal(dynamicRouteMatchesTarget(txtDyn, '/llms.txt'), true);
  assert.equal(dynamicRouteMatchesTarget(txtDyn, '/index.html'), false);

  const htmlDyn = classifyPagesFile('[name].html.ts').route;
  assert.equal(dynamicRouteMatchesTarget(htmlDyn, '/index.html'), true);
  assert.equal(dynamicRouteMatchesTarget(htmlDyn, '/robots.txt'), false);

  const apiHtmlDyn = classifyPagesFile('api/[name].html.ts').route;
  assert.equal(dynamicRouteMatchesTarget(apiHtmlDyn, '/index.html'), false);
  assert.equal(dynamicRouteMatchesTarget(apiHtmlDyn, '/'), false);

  const restDyn = classifyPagesFile('[...slug].astro').route;
  assert.equal(dynamicRouteMatchesTarget(restDyn, '/'), true);
  assert.equal(dynamicRouteMatchesTarget(restDyn, '/index.html'), true);
  assert.equal(dynamicRouteMatchesTarget(restDyn, '/robots.txt'), true);

  const restIndexEndpoint = classifyPagesFile('[...slug]/index.ts').route;
  assert.equal(dynamicRouteMatchesTarget(restIndexEndpoint, '/'), true);
  assert.equal(dynamicRouteMatchesTarget(restIndexEndpoint, '/index.html'), true);

  // Astro collapses only a single terminal `index` segment, never a nested `index/index`.
  const nestedIndexEndpoint = classifyPagesFile('[name].txt/index/index.ts').route;
  assert.equal(nestedIndexEndpoint.pattern, '[name].txt/index');
  assert.equal(dynamicRouteMatchesTarget(nestedIndexEndpoint, '/robots.txt'), false);
});

test('assertSetupRouteBoundaries and assertCatalogRouteCollisions enforce every coexistence and fail-closed rule', () => {
  // Context-only imposes zero restrictions even with dynamic routes.
  assert.doesNotThrow(() =>
    assertSetupRouteBoundaries({
      site: SITE.site,
      routes: resolveManifoldRoutes(false),
      staticRoutes: [{ file: 'src/pages/index.astro', kind: 'page', path: '/' }],
      dynamicRoutes: [{ file: 'src/pages/[...slug].astro', kind: 'page', pattern: '[...slug]' }],
    }),
  );

  // Disjoint explicit Astro pages with spaces (e.g. src/pages/release notes.astro)
  // are allowed alongside disjoint injected routes without applying catalog whitespace restrictions.
  assert.doesNotThrow(() =>
    assertSetupRouteBoundaries({
      site: SITE.site,
      routes: resolveManifoldRoutes({ robots: true }),
      staticRoutes: [{ file: 'src/pages/release notes.astro', kind: 'page', path: '/release notes/' }],
      dynamicRoutes: [],
    }),
  );

  // Disjoint dynamic route beside fixed-only robots/landing passes.
  assert.doesNotThrow(() =>
    assertSetupRouteBoundaries({
      site: SITE.site,
      routes: resolveManifoldRoutes({ robots: true, landing: true }),
      staticRoutes: [{ file: 'src/pages/about.astro', kind: 'page', path: '/about/' }],
      dynamicRoutes: [
        { file: 'src/pages/notes/[slug].astro', kind: 'page', pattern: 'notes/[slug]' },
        { file: 'src/pages/api/[name].html.ts', kind: 'file', pattern: 'api/[name].html' },
      ],
    }),
  );

  // Overlapping dynamic route beside fixed-only robots fails closed naming both routes + /robots.txt.
  assert.throws(
    () =>
      assertSetupRouteBoundaries({
        site: SITE.site,
        routes: resolveManifoldRoutes({ robots: true }),
        staticRoutes: [],
        dynamicRoutes: [{ file: 'src/pages/[name].txt.ts', kind: 'file', pattern: '[name].txt' }],
      }),
    /src\/pages\/\[name\]\.txt\.ts.*injected route robots.*\/robots\.txt/,
  );

  // Overlapping dynamic endpoint beside fixed-only landing fails closed naming both routes + /index.html.
  assert.throws(
    () =>
      assertSetupRouteBoundaries({
        site: SITE.site,
        routes: resolveManifoldRoutes({ landing: true }),
        staticRoutes: [],
        dynamicRoutes: [{ file: 'src/pages/[name].html.ts', kind: 'file', pattern: '[name].html' }],
      }),
    /src\/pages\/\[name\]\.html\.ts.*injected route landing.*index\.html/,
  );

  // Any dynamic route with documents/sources enabled fails closed.
  assert.throws(
    () =>
      assertSetupRouteBoundaries({
        site: SITE.site,
        routes: resolveManifoldRoutes({ documents: true }),
        staticRoutes: [],
        dynamicRoutes: [{ file: 'src/pages/notes/[slug].astro', kind: 'page', pattern: 'notes/[slug]' }],
      }),
    /src\/pages\/notes\/\[slug\]\.astro.*routes\.documents/,
  );

  // Catalog raw source colliding with static src/pages/guide/custom.md.ts fails closed.
  const customDoc = normalizeDocument('guides', {
    id: 'custom',
    filePath: 'src/content/guides/custom.md',
    body: 'Custom body',
    data: { title: 'Custom', description: 'Custom page', draft: false },
  });
  const { catalog: customCatalog } = sampleSite({
    docs: [customDoc],
    resolvePath: () => '/guide/custom/',
    resolveSource: (d) => ({ path: '/guide/custom.md', body: d.body }),
  });
  assert.throws(
    () =>
      assertCatalogRouteCollisions({
        catalog: customCatalog,
        routes: resolveManifoldRoutes(true),
        staticPageRoutes: [{ file: 'src/pages/guide/custom.md.ts', kind: 'file', path: '/guide/custom.md' }],
      }),
    /catalog source "guides\/custom".*src\/pages\/guide\/custom\.md\.ts.*\/guide\/custom\.md/,
  );

  // Catalog document colliding with enabled fixed endpoint /robots.txt fails closed.
  const robotsDoc = normalizeDocument('guides', {
    id: 'robots',
    filePath: 'src/content/guides/robots.md',
    body: 'Robots',
    data: { title: 'Robots', description: 'Robots page', draft: false },
  });
  const { catalog: robotsCatalog } = sampleSite({
    docs: [robotsDoc],
    resolvePath: () => '/robots.txt',
    resolveSource: () => undefined,
  });
  assert.throws(
    () =>
      assertCatalogRouteCollisions({
        catalog: robotsCatalog,
        routes: resolveManifoldRoutes({ documents: true, robots: true }),
        staticPageRoutes: [],
      }),
    /catalog document "guides\/robots".*injected route robots.*\/robots\.txt/,
  );
});

test('manifoldDocs refuses percent-escaped base, malformed math, and routes without entry before build', () => {
  for (const badBase of ['/café', '/a%24b', '/a%25b']) {
    assert.throws(() => manifoldDocs({ site: SITE.site, base: badBase }), /percent-escape/);
  }
  assert.throws(() => manifoldDocs({ site: SITE.site, routes: true }), /requires an `entry` module path/);
  assert.throws(() => manifoldDocs({ site: SITE.site, math: {} }), /requires `\{ unified, remarkMath, rehypeKatex \}`/);
  assert.doesNotThrow(() => manifoldDocs({ site: SITE.site, base: '/kestrel' }));
  assert.doesNotThrow(() => assertEntrySiteMatches({ site: 'https://docs.example', base: '/kestrel/' }, 'https://docs.example', '/kestrel'));
  assert.throws(() => assertEntrySiteMatches({ site: 'https://other.example', base: '/' }, 'https://docs.example', '/'), /entry\.site\.site.*disagrees/);
  assert.throws(() => assertEntrySiteMatches({ site: 'https://docs.example', base: '/' }, 'https://docs.example', '/kestrel'), /entry\.site\.base.*disagrees/);
});

test('five core subpaths never import astro or astro integration files', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  for (const core of ['content', 'render', 'metadata', 'surfaces', 'verify']) {
    const src = await readFile(fileURLToPath(new URL(`../src/${core}.ts`, import.meta.url)), 'utf8');
    assert.doesNotMatch(src, /['"]\.\/astro(?:\.|\/|['"])/, `${core}.ts must not import ./astro`);
    assert.doesNotMatch(src, /@maquinista-dev\/manifold\/astro/, `${core}.ts must not import /astro`);
  }
});
