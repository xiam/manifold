import {
  createDocumentPageProps,
  createLandingProps,
  createSurfaceHandlers,
  expectedFixedSurfaces,
  manifoldDocs,
  type ManifoldDocsEntry,
} from '@maquinista-dev/manifold/astro';
import {
  buildDocumentCatalog,
  buildNavigation,
  normalizeDocument,
  type DocumentCatalog,
  type Navigation,
  type PublishedDocument,
} from '@maquinista-dev/manifold/content';
import type { ComponentRegistry } from '@maquinista-dev/manifold/render';
import type { PublishingSite } from '@maquinista-dev/manifold/surfaces';
import type { DocumentPage, Landing, LandingProps } from '@maquinista-dev/manifold/themes';

const site: PublishingSite = {
  site: 'https://docs.example',
  base: '/',
  title: 'Example Docs',
  description: 'Documentation powered by manifold.',
  lang: 'en',
  contentLicense: {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    summary: ['Documentation is licensed under CC BY 4.0.'],
  },
};

const landing: Landing = {
  title: 'Example Docs',
  description: site.description,
  headline: 'Documentation without boilerplate',
  lede: 'Typed contracts and opt-in Astro routes.',
  primary: { label: 'Quick start', href: '/guides/start/' },
  secondary: { label: 'Reference', href: '/guides/start/' },
  install: { label: 'Install', command: 'pnpm add @maquinista-dev/manifold' },
  features: [{ title: 'Opt-in routes', body: 'Keep explicit src/pages/ or inject standard routes.' }],
  closing: { heading: 'Next', body: 'Read the quick start.', link: { label: 'Quick start', href: '/guides/start/' } },
};

const components: ComponentRegistry = {
  Note: {
    textFallback: ({ title, note }) => `[note${title ? `: ${title}` : ''}] ${note ?? ''}`.trim(),
    htmlFallback: null,
    feedElement: 'aside',
  },
};

declare function loadSite(): Promise<{
  readonly catalog: DocumentCatalog<PublishedDocument>;
  readonly navigation: Navigation<PublishedDocument>;
  readonly entries: ReadonlyMap<string, unknown>;
}>;

// --- example: astro-integration ---
const docsIntegration = manifoldDocs({
  site: site.site,
  base: site.base,
  entry: './src/manifold.ts',
  routes: { landing: true, documents: true, sources: true, llms: true, llmsFull: true, robots: true },
});

const fixedSurfaces = expectedFixedSurfaces(
  { landing: true, documents: true, sources: true, llms: true, llmsFull: true, robots: true },
  { sitemap: true },
);
// --- end ---

// --- example: astro-entry ---
const docsEntry: ManifoldDocsEntry<PublishedDocument, unknown> = {
  site,
  loadSite,
  components,
  collectionTitles: { guides: 'Guides' },
  schemaTypes: { guides: 'TechArticle' },
  landing,
};
// --- end ---

// --- example: astro-explicit-helpers ---
const surfaces = createSurfaceHandlers({
  loadSite,
  site,
  components,
  collectionTitles: { guides: 'Guides' },
});

const landingProps: LandingProps = createLandingProps({ landing, site });

function buildPage(
  catalog: DocumentCatalog<PublishedDocument>,
  navigation: Navigation<PublishedDocument>,
): DocumentPage<PublishedDocument> {
  return createDocumentPageProps({
    catalog,
    navigation,
    identity: { collection: 'guides', id: 'start' },
    headings: [{ depth: 2, slug: 'overview', text: 'Overview' }],
    site,
    collectionTitles: { guides: 'Guides' },
    schemaTypes: { guides: 'TechArticle' },
  });
}
// --- end ---

const _sampleDoc = normalizeDocument('guides', {
  id: 'start',
  filePath: 'src/content/guides/start.md',
  body: 'Body',
  data: { title: 'Start', description: 'Start page', draft: false },
});
const _sampleCatalog = buildDocumentCatalog({
  site: site.site,
  collections: [{ collection: 'guides', documents: [_sampleDoc] }],
  resolvePath: (d) => `/${d.collection}/${d.id}/`,
});
const _sampleNav = buildNavigation(_sampleCatalog, [{ kind: 'document', collection: 'guides', id: 'start' }]);

export type _AstroRefCheck = [
  typeof docsIntegration,
  typeof fixedSurfaces,
  typeof docsEntry,
  typeof surfaces,
  typeof landingProps,
  ReturnType<typeof buildPage>,
  typeof _sampleNav,
];
