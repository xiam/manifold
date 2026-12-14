/**
 * The publication catalog: which collections exist, where each document is
 * served, which documents publish their source, and which resources exist.
 *
 * Pure: it takes entries and returns manifold's admitted catalog. Astro hands it
 * `getCollection` entries (`src/manifold-base.ts`); `manifold verify`
 * (`manifold.verify.ts`) hands it the same files read from disk. One function,
 * so the build and the check cannot disagree about a URL.
 */
import {
  buildDocumentCatalog,
  buildNavigation,
  normalizeDocument,
  type DocumentCatalog,
  type DocumentEntry,
  type Navigation,
  type NavigationNode,
  type PublishedDocument,
  type StaticResource,
} from '@maquinista-dev/manifold/content';
import { NAVIGATION } from './navigation.ts';
import { SITE } from './site.ts';

export const COLLECTIONS = ['guides', 'manual', 'examples'] as const;
export type CollectionName = (typeof COLLECTIONS)[number];

/** Headings on the machine surfaces (`/llms.txt`, `/llms-full.txt`). */
export const COLLECTION_TITLES: Record<CollectionName, string> = {
  guides: 'Guides',
  manual: 'Manual',
  examples: 'Examples',
};

/** A loader entry carrying this site's one extension field (`src/schema.ts`). */
export type SiteEntry = DocumentEntry & { data: DocumentEntry['data'] & { related: string[] } };
export type SiteDocument = PublishedDocument & { related: string[] };
export type SiteCatalog = DocumentCatalog<SiteDocument>;

/** Downloads and outside references. Local files live under `public/`. */
export const RESOURCES: StaticResource[] = [
  {
    kind: 'local',
    id: 'sample-config',
    path: '/downloads/kestrel.example.toml',
    mediaType: 'application/toml',
    title: 'Sample kestrel.toml',
  },
  {
    kind: 'external',
    id: 'toml-spec',
    url: 'https://toml.io/en/v1.0.0',
    mediaType: 'text/html',
    title: 'TOML v1.0.0 specification',
  },
];

/** Which resources each document references, by `collection/id`. */
const RESOURCE_REFERENCES: Record<string, string[]> = {
  'manual/getting-started/configuring': ['toml-spec'],
  'examples/nightly-backup': ['sample-config', 'toml-spec'],
};

/**
 * Paths the site serves outside the catalog: the landing page and the fixed
 * machine surfaces. A document resolving onto one is refused at admission.
 * Like every catalog path they are prefix-free: the prefix is joined only where
 * a URL or an href is written.
 */
export const RESERVED_PATHS = ['/', '/llms.txt', '/llms-full.txt', '/robots.txt', '/sitemap-index.xml', '/sitemap-0.xml'];

/** Every document identity in the tree, in reading order. */
function treeOrder(nodes: readonly NavigationNode[], out: string[] = []): string[] {
  for (const node of nodes) {
    if (node.kind === 'group') treeOrder(node.children, out);
    else if (node.kind === 'document') out.push(`${node.collection}/${node.id}`);
  }
  return out;
}

/**
 * Documents in navigation order, then unlisted documents by id. A loader's
 * order is not a decision anyone made, so it is never used.
 */
function inSiteOrder(documents: SiteDocument[]): SiteDocument[] {
  const order = treeOrder(NAVIGATION);
  const rank = (doc: SiteDocument) => {
    const at = order.indexOf(`${doc.collection}/${doc.id}`);
    return at === -1 ? order.length : at;
  };
  return [...documents].sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function siteCatalog(entries: Record<CollectionName, readonly SiteEntry[]>): SiteCatalog {
  return buildDocumentCatalog<SiteDocument>({
    site: SITE.site,
    base: SITE.base,
    collections: COLLECTIONS.map((collection) => ({
      collection,
      documents: inSiteOrder(entries[collection].map((entry) => normalizeDocument(collection, entry))),
    })),
    resolvePath: (doc) => `/${doc.collection}/${doc.id}/`,
    // Every document publishes its source, beside its page.
    resolveSource: (doc) => ({ path: `/${doc.collection}/${doc.id}${doc.sourceFormat}`, body: doc.body }),
    resources: RESOURCES,
    resolveResources: (doc) => RESOURCE_REFERENCES[`${doc.collection}/${doc.id}`] ?? [],
    reservedPaths: RESERVED_PATHS,
  });
}

export const siteNavigation = (catalog: SiteCatalog): Navigation<SiteDocument> => buildNavigation(catalog, NAVIGATION);
