// The examples in docs/reference/document-surfaces.md, type-checked. Each fenced
// block in that file is a verbatim excerpt of this one.

// --- example: setup ---
import {
  buildDocumentCatalog,
  findDocument,
  joinBase,
  normalizeDocument,
  publishedDocuments,
  type PublishedCollection,
  type PublishedDocument,
} from '@maquinista-dev/manifold/content';
import { buildDocumentDiscovery, type OrganizationIdentity } from '@maquinista-dev/manifold/metadata';
import {
  renderDocumentLlmsFull,
  renderDocumentLlmsIndex,
  renderDocumentSource,
  type DocumentSurfaceInput,
  type PublishingSite,
} from '@maquinista-dev/manifold/surfaces';
import type { ComponentRegistry } from '@maquinista-dev/manifold/render';

const site: PublishingSite = {
  site: 'https://tool.example.dev',
  title: 'Tool',
  description: 'Documentation for Tool.',
  lang: 'en',
  contentLicense: {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    summary: ['Share and adapt, with attribution.'],
  },
};

const manual = [
  normalizeDocument('manual', { id: 'start', filePath: 'src/content/manual/start.md', body: 'Read me first.\n',
    data: { title: 'Getting started', description: 'Chapter one.', draft: false } }),
];
const examples = [
  normalizeDocument('examples', { id: 'starter', filePath: 'src/content/examples/starter.mdx', body: 'A project.\n',
    data: { title: 'Starter project', description: 'A complete example.', draft: false } }),
];

const catalog = buildDocumentCatalog<PublishedDocument>({
  site: site.site,
  collections: [
    { collection: 'manual', documents: manual },
    { collection: 'examples', documents: examples },
  ],
  resolvePath: (doc) => `/${doc.collection}/${doc.id}/`,
  // Only the manual publishes its source, at an endpoint the consumer chose.
  resolveSource: (doc) =>
    doc.collection === 'manual' ? { path: `/${doc.collection}/${doc.id}${doc.sourceFormat}`, body: doc.body } : undefined,
  resources: [{ kind: 'local', id: 'zip', path: '/downloads/starter.zip', mediaType: 'application/zip' }],
  resolveResources: (doc) => (doc.id === 'starter' ? ['zip'] : []),
  reservedPaths: ['/llms.txt', '/llms-full.txt'],
});
// --- end ---

// --- example: metadata ---
const organization: OrganizationIdentity = { name: 'Tool Project', url: 'https://tool.example.dev/' };

const entry = findDocument(catalog, { collection: 'manual', id: 'start' })!;
const discovery = buildDocumentDiscovery({
  // The page's URL is its catalog path under the site prefix. At the root
  // prefix, joinBase returns the path unchanged.
  page: {
    url: new URL(joinBase(catalog.base, entry.path), catalog.origin),
    title: entry.document.title,
    description: entry.document.description,
  },
  // The type is chosen explicitly, per page; there is no default.
  structuredData: { type: 'TechArticle', document: entry.document, organization },
  // No author, contact or sameAs: a project site builds without a person.
  site: { title: site.title, lang: site.lang },
});
// discovery.jsonLd is a TechArticle with Organization author and publisher,
// no datePublished, and dateModified only if the document declares updatedDate.
// --- end ---

// --- example: surfaces ---
const registry: ComponentRegistry = {};
const titles = { manual: 'Manual', examples: 'Examples' };

// src/pages/llms.txt.ts
const index: Response = renderDocumentLlmsIndex({ catalog, site, collectionTitles: titles });
// src/pages/llms-full.txt.ts
const full: Response = renderDocumentLlmsFull({ catalog, site, registry, collectionTitles: titles });

// src/pages/manual/[...id].md.ts — one route per declared endpoint, drafts excluded.
const sourceRoutes = publishedDocuments(catalog)
  .filter((e) => e.source !== undefined)
  .map((e) => ({ path: e.source!.path, response: renderDocumentSource(e) }));
// --- end ---

// --- example: mixed ---
declare const posts: PublishedCollection; // newestFirst(publishedOnly(...)), normalized

const mixed: DocumentSurfaceInput = {
  // On a mixed site, admit the catalog with every post path in reservedPaths
  // (documents.md, N1). The surfaces check the URLs they publish again anyway.
  catalog,
  site,
  posts,
  collectionTitles: titles,
};
const mixedIndex: Response = renderDocumentLlmsIndex(mixed); // documents, then ## Posts
const mixedFull: Response = renderDocumentLlmsFull({ ...mixed, registry }); // documents, then posts
// --- end ---

export { discovery, full, index, mixedFull, mixedIndex, sourceRoutes };
