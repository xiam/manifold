import {
  buildDocumentCatalog,
  buildNavigation,
  documentSchema,
  normalizeDocument,
  type DocumentEntry,
  type PublishedDocument,
} from '@maquinista-dev/manifold/content';
import type { ComponentRegistry } from '@maquinista-dev/manifold/render';
import {
  diagramDescriptionId,
  figureWords,
  themeSiteHref,
  type DocumentPage,
  type LandingProps,
} from '@maquinista-dev/manifold/themes';
import {
  initSite,
  loadMarkdownCollections,
  upgradeSite,
  verifyDocumentSite,
  type ManifoldVerifyConfig,
} from '@maquinista-dev/manifold/tools';

// --- example: verify-config ---
const COLLECTIONS = ['guides'] as const;
const schema = documentSchema();

const components: ComponentRegistry = {
  Note: {
    textFallback: ({ title, note }) => `[note${title ? `: ${title}` : ''}] ${note ?? ''}`.trim(),
    htmlFallback: null,
    feedElement: 'aside',
  },
};

const verifyConfig: ManifoldVerifyConfig<(typeof COLLECTIONS)[number], DocumentEntry, PublishedDocument> = {
  collections: COLLECTIONS,
  schema,
  buildCatalog: (entries) =>
    buildDocumentCatalog({
      site: 'https://example.org',
      collections: COLLECTIONS.map((collection) => ({
        collection,
        documents: entries[collection].map((entry) => normalizeDocument(collection, entry)),
      })),
      resolvePath: (doc) => `/${doc.collection}/${doc.id}/`,
      resolveSource: (doc) => ({ path: `/${doc.collection}/${doc.id}${doc.sourceFormat}`, body: doc.body }),
    }),
  buildNavigation: (catalog) => buildNavigation(catalog, [{ kind: 'document', collection: 'guides', id: 'start' }]),
  components,
  fixedSurfaces: ['index.html', 'llms.txt', 'llms-full.txt', 'robots.txt'],
};
// --- end ---

// --- example: run-verify ---
async function checkBuiltSite(root: string) {
  const entries = await loadMarkdownCollections({ root, collections: COLLECTIONS, schema });
  const { findings, summary } = await verifyDocumentSite(verifyConfig, { root, entries });
  return { findings, summary };
}
// --- end ---

// --- example: init-upgrade ---
async function scaffoldAndUpgrade(dir: string, archive: string) {
  const created = await initSite({ dir, archive, theme: 'ledger', site: 'https://docs.example', base: '/kestrel', math: true });
  const preview = await upgradeSite({ root: created.dir, archive, dryRun: true });
  return { created, preview };
}
// --- end ---

// --- example: theme-helpers ---
const href = themeSiteHref('/docs', '/guides/start/'); // '/docs/guides/start/'
const external = themeSiteHref('/docs', 'https://creativecommons.org/licenses/by/4.0/');
const descId = diagramDescriptionId('/diagrams/flow.svg');
const words = figureWords({ alt: 'System overview', caption: 'Architecture' });
// --- end ---

export type _Check = [DocumentPage, LandingProps, typeof checkBuiltSite, typeof scaffoldAndUpgrade, typeof href, typeof external, typeof descId, typeof words];
