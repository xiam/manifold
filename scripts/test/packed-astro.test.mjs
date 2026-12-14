import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readBuild } from '../lib/compare-builds.mjs';
import { makeWorkRoot, packManifold, runConsumerSteps, runPackedConsumer } from '../lib/packed-consumer.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ORIGIN = 'https://astro-proof.example';
const PREFIX = '/kestrel';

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

async function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }
}

async function createAstroConsumerFixture(dir) {
  const pins = JSON.parse(await readFile(join(REPO_ROOT, 'packages', 'engine', 'consumer-pins.json'), 'utf8'));
  const rootPkg = JSON.parse(await readFile(join(REPO_ROOT, 'package.json'), 'utf8'));
  const projectSitePkg = JSON.parse(await readFile(join(REPO_ROOT, 'examples', 'project-site', 'package.json'), 'utf8'));

  await writeFiles(dir, {
    'pnpm-workspace.yaml': STRICT_WORKSPACE,
    'package.json': `${JSON.stringify({
      name: 'packed-astro-fixture',
      version: '0.0.0',
      private: true,
      type: 'module',
      engines: rootPkg.engines,
      packageManager: pins.resolver,
      dependencies: {
        '@astrojs/markdown-remark': pins.proven['@astrojs/markdown-remark'],
        '@astrojs/mdx': pins.proven['@astrojs/mdx'],
        '@maquinista-dev/manifold': pins.manifold,
        '@mdx-js/mdx': pins.peers['@mdx-js/mdx'],
        astro: pins.peers.astro,
        katex: projectSitePkg.dependencies.katex,
        'rehype-katex': projectSitePkg.dependencies['rehype-katex'],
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
    }, null, 2)}\n`,
    // Plain tsc config without .astro/types.d.ts to prove packaged dist/astro.d.ts
    // reaches virtual-env.d.ts even before astro sync runs.
    'tsconfig.plain.json': `${JSON.stringify({
      compilerOptions: {
        target: 'ES2022',
        module: 'ESNext',
        moduleResolution: 'bundler',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
      },
      include: ['src/plain-virtual-check.ts'],
    }, null, 2)}\n`,
    'src/plain-virtual-check.ts': `import type { ManifoldDocsOptions } from '@maquinista-dev/manifold/astro';
import { entry, routes, site, base } from 'virtual:manifold/docs-context';

export const checkOptions: ManifoldDocsOptions = { site, base };
export const checkTitle: string | undefined = entry?.site.title;
export const checkRobots: boolean = routes.robots;
`,
    'astro.config.mjs': `import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import mdx from '@astrojs/mdx';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { manifoldDocs } from '@maquinista-dev/manifold/astro';

const rawRoutes = process.env.MANIFOLD_ROUTES;
const routes = rawRoutes === undefined ? undefined : JSON.parse(rawRoutes);
const base = process.env.SITE_BASE;
const outDir = process.env.SITE_OUT_DIR || 'dist';
const enableMdx = process.env.DISABLE_MDX !== '1';

export default defineConfig({
  outDir,
  integrations: [
    ...(enableMdx ? [mdx()] : []),
    manifoldDocs({
      site: ${JSON.stringify(ORIGIN)},
      ...(base !== undefined ? { base } : {}),
      entry: './src/manifold.ts',
      ...(routes !== undefined ? { routes } : {}),
      math: { unified, remarkMath, rehypeKatex },
      documentStylesheets: ['katex/dist/katex.min.css'],
    }),
  ],
});
`,
    'src/content.config.ts': `import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { documentSchema } from '@maquinista-dev/manifold/content';

const schema = documentSchema();

export const collections = {
  guides: defineCollection({ loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/guides' }), schema }),
  manual: defineCollection({ loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/manual' }), schema }),
};
`,
    'src/content/guides/custom.md': `---
title: Custom Route Guide
description: Served at a non-default custom catalog path.
---

## Custom Path

This guide lives at a custom catalog URL and includes math: $E = mc^2$.
`,
    'src/content/guides/faq.md': `---
title: FAQ
description: Single-segment root path document.
---

## Questions

Short answers live here.
`,
    'src/content/guides/cafe.md': `---
title: Café Guide
description: Document served at a Unicode catalog path.
---

## Unicode Path

Unicode routes prerender cleanly.
`,
    'src/content/guides/mdx-demo.mdx': `---
title: MDX Demo
description: Uses a registered MDX component with authored text.
---

## Component Example

<Callout title="Heads up" body="Registered component fallback text." />
`,
    'src/content/guides/secret-draft.md': `---
title: Secret Draft
description: Must never be emitted anywhere.
draft: true
---

## Unpublished

Secret draft sentinel token XYZ_DRAFT_999.
`,
    'src/content/manual/getting-started/installing.md': `---
title: Installing
description: Nested document id in the manual collection.
---

## Install Steps

Run pnpm install.
`,
    'src/components/Callout.astro': `---
interface Props {
  title?: string;
  body: string;
}
const { title, body } = Astro.props;
---
<aside data-component="Callout">{title && <strong>{title}</strong>}<p>{body}</p></aside>
`,
    'src/layouts/CustomLanding.astro': `---
import type { LandingProps } from '@maquinista-dev/manifold/themes';
import { themeSiteHref } from '@maquinista-dev/manifold/themes';

type Props = LandingProps;
const { head, landing, site } = Astro.props;
---
<!doctype html>
<html lang={site.lang}>
  <head>
    <meta charset="utf-8" />
    <title>{head.documentTitle}</title>
    <link rel="canonical" href={head.discovery.canonical.href} />
  </head>
  <body>
    <main data-custom-landing>
      <h1>{landing.headline}</h1>
      <a href={themeSiteHref(site.base, landing.primary.href)}>{landing.primary.label}</a>
    </main>
  </body>
</html>
`,
    'src/layouts/CustomDocumentLayout.astro': `---
import type { DocumentLayoutProps } from '@maquinista-dev/manifold/themes';
import { themeSiteHref } from '@maquinista-dev/manifold/themes';

type Props = DocumentLayoutProps;
const { page } = Astro.props;
---
<!doctype html>
<html lang={page.site.lang}>
  <head>
    <meta charset="utf-8" />
    <title>{page.head.documentTitle}</title>
    <link rel="canonical" href={page.head.discovery.canonical.href} />
  </head>
  <body>
    <header><a href={themeSiteHref(page.site.base, '/')}>{page.site.title}</a></header>
    <h1>{page.title}</h1>
    <article data-authored-content>
      <slot />
    </article>
  </body>
</html>
`,
    // Strict TS checks for virtual:manifold/docs-context (without importing @maquinista-dev/manifold/astro
    // or writing any handwritten ambient declaration) and real @astrojs/markdown-remark unified().
    'src/context-check.ts': `import { entry, routes } from 'virtual:manifold/docs-context';

export const observedSiteTitle: string | undefined = entry?.site.title;
export const observedRobotsFlag: boolean = routes.robots;
`,
    'src/math-config-check.ts': `import { unified } from '@astrojs/markdown-remark';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { manifoldDocs } from '@maquinista-dev/manifold/astro';

export const typedIntegration = manifoldDocs({
  site: ${JSON.stringify(ORIGIN)},
  math: { unified, remarkMath, rehypeKatex },
});
`,
    'src/catalog.ts': `import {
  buildDocumentCatalog,
  buildNavigation,
  normalizeBase,
  normalizeDocument,
  type DocumentCatalog,
  type DocumentEntry,
  type Navigation,
  type PublishedDocument,
} from '@maquinista-dev/manifold/content';
import type { ComponentRegistry } from '@maquinista-dev/manifold/render';
import type { PublishingSite } from '@maquinista-dev/manifold/surfaces';
import type { Landing } from '@maquinista-dev/manifold/themes';

const env = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

export const SITE: PublishingSite = {
  site: ${JSON.stringify(ORIGIN)},
  base: normalizeBase(env.SITE_BASE),
  title: 'Astro Proof',
  description: 'Isolated proof of @maquinista-dev/manifold/astro.',
  lang: 'en',
  contentLicense: {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    summary: ['Documentation is licensed under CC BY 4.0.'],
  },
};

export const LANDING: Landing = {
  title: 'Astro Proof',
  description: SITE.description,
  headline: 'Astro Integration Proof',
  lede: 'Opt-in injected routes and explicit helpers.',
  primary: { label: 'Custom Guide', href: '/guide/custom-slug/' },
  secondary: { label: 'Installing', href: '/manual/getting-started/installing/' },
  install: { label: 'Install', command: 'pnpm add @maquinista-dev/manifold' },
  features: [{ title: 'Byte-identical', body: 'Machine surfaces match explicit routes.' }],
  closing: { heading: 'Read', body: 'Open the manual.', link: { label: 'Installing', href: '/manual/getting-started/installing/' } },
};

export const COMPONENTS: ComponentRegistry = {
  Callout: {
    textFallback: ({ title, body }) => \`[callout\${title ? \`: \${title}\` : ''}] \${body ?? ''}\`.trim(),
    htmlFallback: null,
    feedElement: 'aside',
  },
};

export const COLLECTION_TITLES = { guides: 'Guides', manual: 'Manual' } as const;

export function buildSiteCatalog(entries: { guides: readonly DocumentEntry[]; manual: readonly DocumentEntry[] }): DocumentCatalog<PublishedDocument> {
  const collideWith = env.COLLIDE_FIXED;
  const decomposedDoc = env.DECOMPOSED_DOC === '1';
  const decomposedSource = env.DECOMPOSED_SOURCE === '1';
  const percentDoc = env.PERCENT_DOC === '1';
  const percentSource = env.PERCENT_SOURCE === '1';
  const trailingSlashSource = env.TRAILING_SLASH_SOURCE;
  return buildDocumentCatalog({
    site: SITE.site,
    base: SITE.base,
    collections: [
      { collection: 'guides', documents: entries.guides.map((e) => normalizeDocument('guides', e)).sort((a, b) => a.id.localeCompare(b.id)) },
      { collection: 'manual', documents: entries.manual.map((e) => normalizeDocument('manual', e)).sort((a, b) => a.id.localeCompare(b.id)) },
    ],
    resolvePath: (doc) => {
      if (collideWith && doc.collection === 'guides' && doc.id === 'faq') return collideWith;
      if (percentDoc && doc.collection === 'guides' && doc.id === 'custom') return '/caf%25C3%25A9/';
      if (doc.collection === 'guides' && doc.id === 'custom') return '/guide/custom-slug/';
      if (doc.collection === 'guides' && doc.id === 'faq') return '/faq/';
      if (doc.collection === 'guides' && doc.id === 'cafe') return decomposedDoc ? '/cafe\u0301/' : '/café/';
      return \`/\${doc.collection}/\${doc.id}/\`;
    },
    resolveSource: (doc) => {
      if (collideWith && doc.collection === 'guides' && doc.id === 'faq') return undefined;
      if (percentSource && doc.collection === 'guides' && doc.id === 'custom') {
        return { path: '/caf%25C3%25A9.md', body: doc.body };
      }
      if (trailingSlashSource === '.md' && doc.collection === 'guides' && doc.id === 'custom') {
        return { path: '/guide/.md', body: doc.body };
      }
      if (trailingSlashSource === '.mdx' && doc.collection === 'guides' && doc.id === 'mdx-demo') {
        return { path: '/guide/.mdx', body: doc.body };
      }
      if (doc.collection === 'guides' && doc.id === 'custom') return { path: \`/guide/custom-slug\${doc.sourceFormat}\`, body: doc.body };
      if (doc.collection === 'guides' && doc.id === 'faq') return { path: \`/faq\${doc.sourceFormat}\`, body: doc.body };
      if (doc.collection === 'guides' && doc.id === 'cafe') {
        const stem = decomposedSource ? '/cafe\u0301' : '/café';
        return { path: \`\${stem}\${doc.sourceFormat}\`, body: doc.body };
      }
      return { path: \`/\${doc.collection}/\${doc.id}\${doc.sourceFormat}\`, body: doc.body };
    },
  });
}

export function buildSiteNavigation(catalog: DocumentCatalog<PublishedDocument>): Navigation<PublishedDocument> {
  return buildNavigation(catalog, [
    { kind: 'document', collection: 'guides', id: 'cafe' },
    { kind: 'document', collection: 'guides', id: 'custom' },
    { kind: 'document', collection: 'guides', id: 'faq' },
    { kind: 'document', collection: 'guides', id: 'mdx-demo' },
    { kind: 'document', collection: 'manual', id: 'getting-started/installing' },
  ]);
}
`,
    'src/manifold.ts': `import { getCollection, type CollectionEntry } from 'astro:content';
import type { ManifoldDocsEntry } from '@maquinista-dev/manifold/astro';
import type { PublishedDocument } from '@maquinista-dev/manifold/content';
import Callout from './components/Callout.astro';
import CustomDocumentLayout from './layouts/CustomDocumentLayout.astro';
import CustomLanding from './layouts/CustomLanding.astro';
import { buildSiteCatalog, buildSiteNavigation, COLLECTION_TITLES, COMPONENTS, LANDING, SITE } from './catalog.ts';

type AnyEntry = CollectionEntry<'guides'> | CollectionEntry<'manual'>;

let cached: Promise<{ catalog: ReturnType<typeof buildSiteCatalog>; navigation: ReturnType<typeof buildSiteNavigation>; entries: Map<string, AnyEntry> }> | undefined;

export function loadSite() {
  return (cached ??= (async () => {
    const [guides, manual] = await Promise.all([getCollection('guides'), getCollection('manual')]);
    const catalog = buildSiteCatalog({ guides, manual });
    const entries = new Map<string, AnyEntry>();
    for (const entry of [...guides, ...manual]) entries.set(\`\${entry.collection}/\${entry.id}\`, entry);
    return { catalog, navigation: buildSiteNavigation(catalog), entries };
  })());
}

const docsEntry: ManifoldDocsEntry<PublishedDocument, AnyEntry> = {
  site: SITE,
  loadSite,
  components: COMPONENTS,
  collectionTitles: COLLECTION_TITLES,
  schemaTypes: { guides: 'TechArticle', manual: 'TechArticle' },
  landing: LANDING,
  robotsPreamble: ['Astro Proof documentation.'],
  layout: {
    Landing: CustomLanding,
    DocumentLayout: CustomDocumentLayout,
    mdxComponents: { Callout },
  },
};

export default docsEntry;
`,
  });
}

const EXPLICIT_PAGES = {
  'src/pages/index.astro': `---
import { createLandingProps } from '@maquinista-dev/manifold/astro';
import CustomLanding from '../layouts/CustomLanding.astro';
import { LANDING, SITE } from '../catalog.ts';
const props = createLandingProps({ landing: LANDING, site: SITE });
---
<CustomLanding head={props.head} landing={props.landing} site={props.site} />
`,
  'src/pages/[...slug].astro': `---
import { render } from 'astro:content';
import 'katex/dist/katex.min.css';
import { catalogPathToRestParam, createDocumentPageProps } from '@maquinista-dev/manifold/astro';
import { publishedDocuments, type DocumentIdentity } from '@maquinista-dev/manifold/content';
import Callout from '../components/Callout.astro';
import CustomDocumentLayout from '../layouts/CustomDocumentLayout.astro';
import { COLLECTION_TITLES, SITE } from '../catalog.ts';
import { loadSite } from '../manifold.ts';

export async function getStaticPaths() {
  const { catalog } = await loadSite();
  return publishedDocuments(catalog).map((item) => ({
    params: { slug: catalogPathToRestParam(item.path) },
    props: { identity: { collection: item.document.collection, id: item.document.id } },
  }));
}

const { identity } = Astro.props as { identity: DocumentIdentity };
const { catalog, navigation, entries } = await loadSite();
const entry = entries.get(\`\${identity.collection}/\${identity.id}\`)!;
const { Content, headings } = await render(entry);
const page = createDocumentPageProps({ catalog, navigation, identity, headings, site: SITE, collectionTitles: COLLECTION_TITLES });
---
<CustomDocumentLayout page={page}><Content components={{ Callout }} /></CustomDocumentLayout>
`,
  'src/pages/llms.txt.ts': `import type { APIRoute } from 'astro';
import { createSurfaceHandlers } from '@maquinista-dev/manifold/astro';
import { COLLECTION_TITLES, COMPONENTS, SITE } from '../catalog.ts';
import { loadSite } from '../manifold.ts';
export const GET: APIRoute = createSurfaceHandlers({ loadSite, site: SITE, components: COMPONENTS, collectionTitles: COLLECTION_TITLES }).llms.GET;
`,
  'src/pages/llms-full.txt.ts': `import type { APIRoute } from 'astro';
import { createSurfaceHandlers } from '@maquinista-dev/manifold/astro';
import { COLLECTION_TITLES, COMPONENTS, SITE } from '../catalog.ts';
import { loadSite } from '../manifold.ts';
export const GET: APIRoute = createSurfaceHandlers({ loadSite, site: SITE, components: COMPONENTS, collectionTitles: COLLECTION_TITLES }).llmsFull.GET;
`,
  'src/pages/robots.txt.ts': `import type { APIRoute } from 'astro';
import { createSurfaceHandlers } from '@maquinista-dev/manifold/astro';
import { COMPONENTS, SITE } from '../catalog.ts';
import { loadSite } from '../manifold.ts';
export const GET: APIRoute = createSurfaceHandlers({ loadSite, site: SITE, components: COMPONENTS, robotsPreamble: ['Astro Proof documentation.'] }).robots.GET;
`,
  'src/pages/[...manifoldSource].md.ts': `import type { APIRoute } from 'astro';
import { createSurfaceHandlers } from '@maquinista-dev/manifold/astro';
import { COMPONENTS, SITE } from '../catalog.ts';
import { loadSite } from '../manifold.ts';
const handler = createSurfaceHandlers({ loadSite, site: SITE, components: COMPONENTS }).mdSource;
export const getStaticPaths = handler.getStaticPaths;
export const GET: APIRoute = handler.GET;
`,
  'src/pages/[...manifoldSource].mdx.ts': `import type { APIRoute } from 'astro';
import { createSurfaceHandlers } from '@maquinista-dev/manifold/astro';
import { COMPONENTS, SITE } from '../catalog.ts';
import { loadSite } from '../manifold.ts';
const handler = createSurfaceHandlers({ loadSite, site: SITE, components: COMPONENTS }).mdxSource;
export const getStaticPaths = handler.getStaticPaths;
export const GET: APIRoute = handler.GET;
`,
};

async function resetPages(consumerDir, pages) {
  await rm(join(consumerDir, 'src', 'pages'), { recursive: true, force: true });
  await writeFiles(consumerDir, pages);
}

test('packed @maquinista-dev/manifold/astro proves context-only, types, math, Unicode paths, coexistence, collisions, full injection, byte-equivalence, and prefix refusal', async (t) => {
  const work = await makeWorkRoot('manifold-packed-astro-');
  t.after(() => rm(work, { recursive: true, force: true }));

  const artifact = await packManifold({ repoRoot: REPO_ROOT, destination: join(work, 'pack') });
  const source = join(work, 'source');
  await createAstroConsumerFixture(source);
  await writeFiles(source, EXPLICIT_PAGES);

  // 1. Context-only mode (entry set, routes omitted & false) + strict `astro check`
  //    proving virtual:manifold/docs-context, real unified() math option, and APIRoute compatibility.
  const installed = await runPackedConsumer({
    source,
    artifact,
    repoRoot: REPO_ROOT,
    workRoot: work,
    name: 'consumer',
    subpaths: ['astro', 'content', 'metadata', 'render', 'surfaces', 'themes', 'verify'],
    steps: [
      { name: 'astro check (virtual context + math + APIRoute)', command: ['pnpm', 'run', 'check'] },
      { name: 'explicit / (routes omitted)', command: ['pnpm', 'run', 'build'], env: { SITE_OUT_DIR: 'dist-explicit-root' } },
      { name: 'explicit / (routes false)', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: 'false', SITE_OUT_DIR: 'dist-explicit-false' } },
    ],
  });
  assert.equal(installed.failed, undefined, `context-only failed (${installed.failed?.name}):\n${installed.failed?.output}`);

  const explicitPrefixedStep = await runConsumerSteps(
    installed.dir,
    [{ name: 'explicit /kestrel', command: ['pnpm', 'run', 'build'], env: { SITE_OUT_DIR: 'dist-explicit-prefixed' } }],
    { repoRoot: REPO_ROOT, base: { variable: 'SITE_BASE', value: PREFIX } },
  );
  assert.equal(explicitPrefixedStep.failed, undefined, explicitPrefixedStep.failed?.output);

  // 2. Full route injection (routes: true) + disjoint static src/pages/about.astro at / and /kestrel.
  await resetPages(installed.dir, {
    'src/pages/about.astro': `---\n---\n<!doctype html><html><body><p>Static about page.</p></body></html>\n`,
  });

  const injectedRootStep = await runConsumerSteps(
    installed.dir,
    [{ name: 'injected /', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: 'true', SITE_OUT_DIR: 'dist-injected-root' } }],
    { repoRoot: REPO_ROOT },
  );
  assert.equal(injectedRootStep.failed, undefined, `injected / failed:\n${injectedRootStep.failed?.output}`);

  const injectedPrefixedStep = await runConsumerSteps(
    installed.dir,
    [{ name: 'injected /kestrel', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: 'true', SITE_OUT_DIR: 'dist-injected-prefixed' } }],
    { repoRoot: REPO_ROOT, base: { variable: 'SITE_BASE', value: PREFIX } },
  );
  assert.equal(injectedPrefixedStep.failed, undefined, `injected /kestrel failed:\n${injectedPrefixedStep.failed?.output}`);

  const [explicitRoot, explicitPrefixed, injectedRoot, injectedPrefixed] = await Promise.all([
    readBuild(join(installed.dir, 'dist-explicit-root')),
    readBuild(join(installed.dir, 'dist-explicit-prefixed')),
    readBuild(join(installed.dir, 'dist-injected-root')),
    readBuild(join(installed.dir, 'dist-injected-prefixed')),
  ]);

  const decoder = new TextDecoder();
  for (const [label, expBuild, injBuild] of [
    ['/', explicitRoot, injectedRoot],
    [PREFIX, explicitPrefixed, injectedPrefixed],
  ]) {
    const prefix = label === '/' ? '' : label;
    // Expected HTML pages, Unicode path, and static coexistence.
    for (const file of [
      'index.html',
      'about/index.html',
      'café/index.html',
      'café.md',
      'guide/custom-slug/index.html',
      'guide/custom-slug.md',
      'faq/index.html',
      'faq.md',
      'guides/mdx-demo/index.html',
      'guides/mdx-demo.mdx',
      'manual/getting-started/installing/index.html',
      'manual/getting-started/installing.md',
      'llms.txt',
      'llms-full.txt',
      'robots.txt',
    ]) {
      assert.ok(injBuild.has(file), `${label}: missing emitted file ${file}`);
    }

    // Unicode document retains canonical percent-encoded URL under / and /kestrel.
    const cafeHtml = decoder.decode(injBuild.get('café/index.html'));
    assert.match(cafeHtml, new RegExp(`rel="canonical" href="${ORIGIN}${prefix}/caf%C3%A9/"`));

    // Real math pipeline typesets formula via KaTeX HTML + MathML.
    const customHtml = decoder.decode(injBuild.get('guide/custom-slug/index.html'));
    assert.match(customHtml, /class="katex"/, `${label}: expected KaTeX typeset HTML on custom guide`);
    assert.match(customHtml, /<math\b/, `${label}: expected MathML output on custom guide`);

    // MDX component rendered in HTML and text fallback present in llms-full.txt.
    const mdxHtml = decoder.decode(injBuild.get('guides/mdx-demo/index.html'));
    assert.match(mdxHtml, /data-component="Callout"/);
    assert.match(mdxHtml, /Registered component fallback text\./);

    // Byte-identical machine surfaces and raw sources vs explicit routes (including Unicode source)!
    for (const surface of [
      'llms.txt',
      'llms-full.txt',
      'robots.txt',
      'café.md',
      'guide/custom-slug.md',
      'faq.md',
      'guides/mdx-demo.mdx',
      'manual/getting-started/installing.md',
    ]) {
      assert.ok(
        injBuild.get(surface).equals(expBuild.get(surface)),
        `${label}: injected ${surface} differs from explicit ${surface}`,
      );
    }
    // Every raw-source URL advertised in llms.txt resolves to an emitted file on disk.
    const llmsText = decoder.decode(injBuild.get('llms.txt'));
    const advertisedSources = [...llmsText.matchAll(new RegExp(`${ORIGIN.replace('.', '\\.')}(${prefix.replace('/', '\\/')}\\/[^\\s)]+\\.mdx?)`, 'g'))].map((m) => m[1]);
    assert.ok(advertisedSources.length >= 5, `${label}: expected at least 5 advertised source URLs in llms.txt, got ${advertisedSources.length}`);
    for (const urlPath of advertisedSources) {
      const stripped = prefix === '' ? urlPath.slice(1) : urlPath.slice(prefix.length + 1);
      const emittedPath = decodeURIComponent(stripped);
      assert.ok(injBuild.has(emittedPath), `${label}: llms.txt advertises ${urlPath}, but ${emittedPath} was not emitted`);
    }

    const llmsFullText = decoder.decode(injBuild.get('llms-full.txt'));
    assert.match(llmsFullText, /\[callout: Heads up\] Registered component fallback text\./);

    // Draft absent from every emitted file and surface.
    for (const [path, bytes] of injBuild) {
      assert.ok(!path.includes('secret-draft'), `${label}: draft file emitted: ${path}`);
      if (/\.(html|txt|md|mdx)$/.test(path)) {
        const text = decoder.decode(bytes);
        assert.ok(!text.includes('XYZ_DRAFT_999') && !text.includes('Secret Draft'), `${label}: draft leaked into ${path}`);
      }
    }
  }

  // 3. Disjoint dynamic route coexistence + non-route .mjs file ignored by Astro router.
  await resetPages(installed.dir, {
    'src/pages/notes/[slug].astro': `---\nexport function getStaticPaths() { return [{ params: { slug: 'one' } }]; }\n---\n<!doctype html><html><body>Note one</body></html>\n`,
    'src/pages/api/[name].html.ts': `export function getStaticPaths() { return [{ params: { name: 'status' } }]; }\nexport function GET() { return new Response('ok'); }\n`,
    'src/pages/[name].txt.mjs': `export function getStaticPaths() { return [{ params: { name: 'robots' } }]; }\nexport function GET() { return new Response('ignored by Astro'); }\n`,
  });
  const disjointDyn = await runConsumerSteps(
    installed.dir,
    [
      { name: 'disjoint dynamic + .mjs + robots', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ robots: true }), SITE_OUT_DIR: 'dist-dyn-robots' } },
      { name: 'disjoint dynamic + landing', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ landing: true }), SITE_OUT_DIR: 'dist-dyn-landing' } },
    ],
    { repoRoot: REPO_ROOT },
  );
  assert.equal(disjointDyn.failed, undefined, `disjoint dynamic failed (${disjointDyn.failed?.name}):\n${disjointDyn.failed?.output}`);

  // 4. Concrete collision controls (all must fail closed naming both routes and the exact path).
  // 4a. Catalog raw source colliding with explicit static source route (src/pages/guide/custom-slug.md.ts).
  await resetPages(installed.dir, {
    'src/pages/guide/custom-slug.md.ts': `export function GET() { return new Response('static override'); }\n`,
  });
  const ctrlStaticSource = await runConsumerSteps(
    installed.dir,
    [{ name: 'collision static source', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: 'true', SITE_OUT_DIR: 'dist-fail-1' } }],
    { repoRoot: REPO_ROOT },
  );
  assert.ok(ctrlStaticSource.failed, 'expected catalog source vs static source collision to fail');
  assert.match(ctrlStaticSource.failed.output, /catalog source "guides\/custom"/);
  assert.match(ctrlStaticSource.failed.output, /src\/pages\/guide\/custom-slug\.md\.ts/);
  assert.match(ctrlStaticSource.failed.output, /\/guide\/custom-slug\.md/);

  // 4b. Catalog document path colliding with enabled fixed endpoints (/robots.txt, /llms.txt, / vs landing).
  await resetPages(installed.dir, {});
  for (const [fixedPath, routeLabel] of [
    ['/robots.txt', /injected route robots/],
    ['/llms.txt', /injected route llms/],
    ['/', /injected route landing/],
  ]) {
    const ctrlFixed = await runConsumerSteps(
      installed.dir,
      [{ name: `collision fixed ${fixedPath}`, command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: 'true', COLLIDE_FIXED: fixedPath, SITE_OUT_DIR: 'dist-fail-fixed' } }],
      { repoRoot: REPO_ROOT },
    );
    assert.ok(ctrlFixed.failed, `expected catalog collision with ${fixedPath} to fail`);
    assert.match(ctrlFixed.failed.output, /catalog document "guides\/faq"/);
    assert.match(ctrlFixed.failed.output, routeLabel);
    assert.ok(ctrlFixed.failed.output.includes(fixedPath), `expected diagnostic to name ${fixedPath}:\n${ctrlFixed.failed.output}`);
  }

  // 4c. Dynamic src/pages/ route overlapping routes.documents / routes.sources.
  await resetPages(installed.dir, {
    'src/pages/notes/[slug].astro': `---\nexport function getStaticPaths() { return [{ params: { slug: 'one' } }]; }\n---\n<html></html>\n`,
  });
  const ctrlDynCatalog = await runConsumerSteps(
    installed.dir,
    [{ name: 'collision dynamic + documents', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ documents: true }), SITE_OUT_DIR: 'dist-fail-dyn-cat' } }],
    { repoRoot: REPO_ROOT },
  );
  assert.ok(ctrlDynCatalog.failed, 'expected dynamic route + routes.documents to fail');
  assert.match(ctrlDynCatalog.failed.output, /src\/pages\/notes\/\[slug\]\.astro/);
  assert.match(ctrlDynCatalog.failed.output, /routes\.documents/);

  // 4d. Selective fixed-only robots: true + dynamic src/pages/[name].txt.ts emitting /robots.txt.
  await resetPages(installed.dir, {
    'src/pages/[name].txt.ts': `export function getStaticPaths() { return [{ params: { name: 'robots' } }]; }\nexport function GET() { return new Response('hi'); }\n`,
  });
  const ctrlDynRobots = await runConsumerSteps(
    installed.dir,
    [{ name: 'collision dynamic txt + robots', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ robots: true }), SITE_OUT_DIR: 'dist-fail-dyn-robots' } }],
    { repoRoot: REPO_ROOT },
  );
  assert.ok(ctrlDynRobots.failed, 'expected [name].txt.ts + robots: true to fail');
  assert.match(ctrlDynRobots.failed.output, /src\/pages\/\[name\]\.txt\.ts/);
  assert.match(ctrlDynRobots.failed.output, /injected route robots/);
  assert.match(ctrlDynRobots.failed.output, /\/robots\.txt/);

  // 4e. Selective fixed-only landing: true + dynamic src/pages/[name].html.ts emitting /index.html.
  await resetPages(installed.dir, {
    'src/pages/[name].html.ts': `export function getStaticPaths() { return [{ params: { name: 'index' } }]; }\nexport function GET() { return new Response('hi'); }\n`,
  });
  const ctrlDynLanding = await runConsumerSteps(
    installed.dir,
    [{ name: 'collision dynamic html + landing', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ landing: true }), SITE_OUT_DIR: 'dist-fail-dyn-landing' } }],
    { repoRoot: REPO_ROOT },
  );
  assert.ok(ctrlDynLanding.failed, 'expected [name].html.ts + landing: true to fail');
  assert.match(ctrlDynLanding.failed.output, /src\/pages\/\[name\]\.html\.ts/);
  assert.match(ctrlDynLanding.failed.output, /injected route landing/);
  assert.match(ctrlDynLanding.failed.output, /index\.html/);

  // 4f. Astro .markdown page extension colliding with robots: true (src/pages/robots.txt.markdown).
  await resetPages(installed.dir, {
    'src/pages/robots.txt.markdown': '# Shadow robots\n',
  });
  const ctrlMarkdownRobots = await runConsumerSteps(
    installed.dir,
    [{ name: 'collision markdown + robots', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ robots: true }), SITE_OUT_DIR: 'dist-fail-md-robots' } }],
    { repoRoot: REPO_ROOT },
  );
  assert.ok(ctrlMarkdownRobots.failed, 'expected robots.txt.markdown + robots: true to fail');
  assert.match(ctrlMarkdownRobots.failed.output, /src\/pages\/robots\.txt\.markdown/);
  assert.match(ctrlMarkdownRobots.failed.output, /injected route robots/);
  assert.match(ctrlMarkdownRobots.failed.output, /\/robots\.txt/);

  // 4g. Collapsed static index endpoint (src/pages/robots.txt/index.ts) colliding with robots: true.
  await resetPages(installed.dir, {
    'src/pages/robots.txt/index.ts': `export function GET() { return new Response('shadow'); }\n`,
  });
  const ctrlIndexEndpointRobots = await runConsumerSteps(
    installed.dir,
    [{ name: 'collision index endpoint + robots', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ robots: true }), SITE_OUT_DIR: 'dist-fail-idx-robots' } }],
    { repoRoot: REPO_ROOT },
  );
  assert.ok(ctrlIndexEndpointRobots.failed, 'expected robots.txt/index.ts + robots: true to fail');
  assert.match(ctrlIndexEndpointRobots.failed.output, /src\/pages\/robots\.txt\/index\.ts/);
  assert.match(ctrlIndexEndpointRobots.failed.output, /injected route robots/);
  assert.match(ctrlIndexEndpointRobots.failed.output, /\/robots\.txt/);

  // 4h. Collapsed dynamic index endpoint (src/pages/[...slug]/index.ts) colliding with landing: true.
  await resetPages(installed.dir, {
    'src/pages/[...slug]/index.ts': `export function getStaticPaths() { return [{ params: { slug: undefined } }]; }\nexport function GET() { return new Response('shadow root'); }\n`,
  });
  const ctrlIndexEndpointLanding = await runConsumerSteps(
    installed.dir,
    [{ name: 'collision dynamic index endpoint + landing', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ landing: true }), SITE_OUT_DIR: 'dist-fail-idx-landing' } }],
    { repoRoot: REPO_ROOT },
  );
  assert.ok(ctrlIndexEndpointLanding.failed, 'expected [...slug]/index.ts + landing: true to fail');
  assert.match(ctrlIndexEndpointLanding.failed.output, /src\/pages\/\[\.\.\.slug\]\/index\.ts/);
  assert.match(ctrlIndexEndpointLanding.failed.output, /injected route landing/);
  assert.match(ctrlIndexEndpointLanding.failed.output, /"\/"/);

  // 4i. Active page extensions: src/pages/robots.txt.mdx is ignored without
  // @astrojs/mdx (robots.txt builds and emits), and fails closed with @astrojs/mdx.
  await resetPages(installed.dir, {
    'src/pages/robots.txt.mdx': '# Shadow MDX robots\n',
  });
  const ctrlMdxWithout = await runConsumerSteps(
    installed.dir,
    [{ name: 'robots.txt.mdx without mdx integration', command: ['pnpm', 'run', 'build'], env: { DISABLE_MDX: '1', MANIFOLD_ROUTES: JSON.stringify({ robots: true }), SITE_OUT_DIR: 'dist-no-mdx-robots' } }],
    { repoRoot: REPO_ROOT },
  );
  assert.equal(ctrlMdxWithout.failed, undefined, `robots.txt.mdx without @astrojs/mdx should succeed:\n${ctrlMdxWithout.failed?.output}`);
  const noMdxBuild = await readBuild(join(installed.dir, 'dist-no-mdx-robots'));
  assert.ok(noMdxBuild.has('robots.txt'), 'expected dist/robots.txt when @astrojs/mdx is absent');
  assert.match(decoder.decode(noMdxBuild.get('robots.txt')), /User-agent:/);

  const ctrlMdxWith = await runConsumerSteps(
    installed.dir,
    [{ name: 'robots.txt.mdx with mdx integration', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ robots: true }), SITE_OUT_DIR: 'dist-fail-mdx-robots' } }],
    { repoRoot: REPO_ROOT },
  );
  assert.ok(ctrlMdxWith.failed, 'expected robots.txt.mdx + @astrojs/mdx + robots: true to fail');
  assert.match(ctrlMdxWith.failed.output, /src\/pages\/robots\.txt\.mdx/);
  assert.match(ctrlMdxWith.failed.output, /injected route robots/);
  assert.match(ctrlMdxWith.failed.output, /\/robots\.txt/);

  // 4j. Decomposed Unicode (NFD) document and raw-source paths are refused
  // with clear diagnostics at both / and /kestrel rather than emitting NFC
  // files that disagree with NFD canonical URLs.
  await resetPages(installed.dir, {});
  for (const base of ['/', PREFIX]) {
    const ctrlDecomposedDoc = await runConsumerSteps(
      installed.dir,
      [{ name: `decomposed doc (${base})`, command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ documents: true }), DECOMPOSED_DOC: '1', SITE_BASE: base, SITE_OUT_DIR: 'dist-fail-nfd-doc' } }],
      { repoRoot: REPO_ROOT },
    );
    assert.ok(ctrlDecomposedDoc.failed, `expected decomposed doc path at ${base} to fail`);
    assert.match(ctrlDecomposedDoc.failed.output, /\/cafe%CC%81\//);
    assert.match(ctrlDecomposedDoc.failed.output, /NFC/);

    const ctrlDecomposedSrc = await runConsumerSteps(
      installed.dir,
      [{ name: `decomposed source (${base})`, command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ sources: true }), DECOMPOSED_SOURCE: '1', SITE_BASE: base, SITE_OUT_DIR: 'dist-fail-nfd-src' } }],
      { repoRoot: REPO_ROOT },
    );
    assert.ok(ctrlDecomposedSrc.failed, `expected decomposed source path at ${base} to fail`);
    assert.match(ctrlDecomposedSrc.failed.output, /\/cafe%CC%81\.md/);
    assert.match(ctrlDecomposedSrc.failed.output, /NFC/);

    // 4k. Directory-trailing bare extension source paths (/guide/.md and /guide/.mdx)
    // are refused before Astro can strip the trailing slash and emit guide.md/guide.mdx.
    for (const ext of ['.md', '.mdx']) {
      const ctrlTrailingSlashSrc = await runConsumerSteps(
        installed.dir,
        [{ name: `trailing-slash source ${ext} (${base})`, command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ sources: true }), TRAILING_SLASH_SOURCE: ext, SITE_BASE: base, SITE_OUT_DIR: 'dist-fail-slash-src' } }],
        { repoRoot: REPO_ROOT },
      );
      assert.ok(ctrlTrailingSlashSrc.failed, `expected /guide/${ext} at ${base} to fail`);
      assert.ok(ctrlTrailingSlashSrc.failed.output.includes(`/guide/${ext}`), `expected diagnostic to name /guide/${ext}:\n${ctrlTrailingSlashSrc.failed.output}`);
      assert.match(ctrlTrailingSlashSrc.failed.output, /empty filename stem/);
    }

    // 4k2. Literal "%" in catalog paths (/caf%25C3%25A9/ and /caf%25C3%25A9.md)
    // is refused before Astro's decodeURI route matching can double-decode and
    // render another document's props (e.g. /caf%C3%A9/).
    const ctrlPercentDoc = await runConsumerSteps(
      installed.dir,
      [{ name: `percent doc (${base})`, command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ documents: true }), PERCENT_DOC: '1', SITE_BASE: base, SITE_OUT_DIR: 'dist-fail-pct-doc' } }],
      { repoRoot: REPO_ROOT },
    );
    assert.ok(ctrlPercentDoc.failed, `expected /caf%25C3%25A9/ document at ${base} to fail`);
    assert.match(ctrlPercentDoc.failed.output, /\/caf%25C3%25A9\//);
    assert.match(ctrlPercentDoc.failed.output, /literal "%"/);

    const ctrlPercentSrc = await runConsumerSteps(
      installed.dir,
      [{ name: `percent source (${base})`, command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ sources: true }), PERCENT_SOURCE: '1', SITE_BASE: base, SITE_OUT_DIR: 'dist-fail-pct-src' } }],
      { repoRoot: REPO_ROOT },
    );
    assert.ok(ctrlPercentSrc.failed, `expected /caf%25C3%25A9.md source at ${base} to fail`);
    assert.match(ctrlPercentSrc.failed.output, /\/caf%25C3%25A9\.md/);
    assert.match(ctrlPercentSrc.failed.output, /literal "%"/);

    // 4k3. Astro reserved status-code paths (/404/, /500/) are refused before
    // Astro emits 404.html/500.html disagreeing with directory URLs at / and /kestrel.
    for (const statusPath of ['/404/', '/500/']) {
      const ctrlStatusDoc = await runConsumerSteps(
        installed.dir,
        [{ name: `status path ${statusPath} (${base})`, command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: 'true', COLLIDE_FIXED: statusPath, SITE_BASE: base, SITE_OUT_DIR: 'dist-fail-status' } }],
        { repoRoot: REPO_ROOT },
      );
      assert.ok(ctrlStatusDoc.failed, `expected status path ${statusPath} at ${base} to fail`);
      assert.ok(ctrlStatusDoc.failed.output.includes(statusPath), `expected diagnostic to name ${statusPath}:\n${ctrlStatusDoc.failed.output}`);
      assert.match(ctrlStatusDoc.failed.output, /status-code pages/);
    }
  }

  // 4l. Disjoint explicit Astro pages with spaces (src/pages/release notes.astro)
  // build cleanly alongside disjoint injected routes (routes: { robots: true }).
  await resetPages(installed.dir, {
    'src/pages/release notes.astro': `---\n---\n<!doctype html><html><body><h1>Release Notes</h1></body></html>\n`,
  });
  const ctrlSpacesPage = await runConsumerSteps(
    installed.dir,
    [{ name: 'explicit page with spaces + robots', command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: JSON.stringify({ robots: true }), SITE_OUT_DIR: 'dist-spaces-robots' } }],
    { repoRoot: REPO_ROOT },
  );
  assert.equal(ctrlSpacesPage.failed, undefined, `release notes.astro + robots: true failed:\n${ctrlSpacesPage.failed?.output}`);
  const spacesBuild = await readBuild(join(installed.dir, 'dist-spaces-robots'));
  assert.ok(spacesBuild.has('release notes/index.html'), 'expected release notes/index.html');
  assert.ok(spacesBuild.has('robots.txt'), 'expected robots.txt alongside release notes/index.html');

  // 4m. Plain tsc (without .astro/types.d.ts) resolves virtual:manifold/docs-context
  // through the packaged dist/astro.d.ts reference to dist/astro/virtual-env.d.ts.
  const ctrlPlainTsc = await runConsumerSteps(
    installed.dir,
    [{ name: 'plain tsc without .astro types', command: ['pnpm', 'exec', 'tsc', '-p', 'tsconfig.plain.json'] }],
    { repoRoot: REPO_ROOT },
  );
  assert.equal(ctrlPlainTsc.failed, undefined, `plain tsc without .astro/types.d.ts failed:\n${ctrlPlainTsc.failed?.output}`);

  // 5. Prefix refusal: percent-escaped base (/café and /a%24b) refused before build.
  await resetPages(installed.dir, {});
  for (const badBase of ['/café', '/a%24b']) {
    const ctrlBadBase = await runConsumerSteps(
      installed.dir,
      [{ name: `bad base ${badBase}`, command: ['pnpm', 'run', 'build'], env: { MANIFOLD_ROUTES: 'true', SITE_BASE: badBase, SITE_OUT_DIR: 'dist-fail-base' } }],
      { repoRoot: REPO_ROOT },
    );
    assert.ok(ctrlBadBase.failed, `expected percent-escaped base "${badBase}" to be refused`);
    assert.match(ctrlBadBase.failed.output, /percent-escape/);
  }
});
