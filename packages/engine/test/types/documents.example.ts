// The examples in docs/reference/documents.md, type-checked. Each fenced block
// in that file is a verbatim excerpt of this one.

// --- example: entries ---
import { z } from 'astro/zod';
import {
  buildDocumentCatalog,
  documentSchema,
  documentSource,
  findDocument,
  normalizeDocument,
  publishedDocuments,
  type DocumentEntry,
  type PublishedDocument,
} from '@maquinista-dev/manifold/content';

// Two collections, each with a document whose id is "install".
const guideEntries: DocumentEntry[] = [
  { id: 'install', filePath: 'src/content/guides/install.md', body: '# Install\n',
    data: { title: 'Install', description: 'Install the tool.', draft: false } },
];
const manualSchema = documentSchema().extend({ chapter: z.number().int() });
const manualEntries = [
  { id: 'install', filePath: 'src/content/manual/install.mdx', body: '# Installing\n',
    data: manualSchema.parse({ title: 'Installing', description: 'Chapter one.', chapter: 1 }) },
  { id: 'configure', filePath: 'src/content/manual/configure.md', body: '# Configure\n',
    data: manualSchema.parse({ title: 'Configure', description: 'Chapter two.', chapter: 2, draft: true }) },
];

const guides = guideEntries.map((entry) => normalizeDocument('guides', entry));
const manual = manualEntries.map((entry) => normalizeDocument('manual', entry));
const chapter: number = manual[0].chapter; // extension fields stay typed
// --- end ---

// --- example: catalog ---
const catalog = buildDocumentCatalog<PublishedDocument>({
  site: 'https://tool.example.dev',
  // Consumer order: the manual reads in the order listed, never by date or name.
  collections: [
    { collection: 'guides', documents: guides },
    { collection: 'manual', documents: manual },
  ],
  resolvePath: (doc) => (doc.collection === 'manual' ? `/manual/${doc.id}/` : `/guides/${doc.id}/`),
  // Only the guides publish their source; the manual renders HTML only.
  resolveSource: (doc) =>
    doc.collection === 'guides' ? { path: `/guides/${doc.id}${doc.sourceFormat}`, body: doc.body } : undefined,
  resources: [
    { kind: 'local', id: 'starter', path: '/downloads/starter.zip', mediaType: 'application/zip' },
    { kind: 'external', id: 'spec', url: 'https://spec.example.org/', mediaType: 'text/html' },
  ],
  resolveResources: (doc) => (doc.collection === 'manual' && doc.id === 'install' ? ['starter', 'spec'] : []),
  // N1: what the post collection and machine surfaces already serve.
  reservedPaths: ['/posts/hello/', '/posts/hello.md', '/llms.txt'],
});
// --- end ---

// --- example: views ---
const published = publishedDocuments(catalog); // guides/install, manual/install — the draft is excluded
const guide = findDocument(catalog, { collection: 'guides', id: 'install' });
const sourceBody: string | undefined = guide ? documentSource(guide).body : undefined;
// documentSource(findDocument(catalog, { collection: 'manual', id: 'install' })!) throws:
// the manual chapter has no raw-source capability.
// --- end ---

// --- example: prefix ---
import { joinBase, normalizeBase } from '@maquinista-dev/manifold/content';

// Paths stay prefix-free; the catalog records the canonical prefix.
const prefixed = buildDocumentCatalog<PublishedDocument>({
  site: 'https://tool.example.dev',
  base: '/docs/',
  collections: [{ collection: 'guides', documents: guides }],
  resolvePath: (doc) => `/guides/${doc.id}/`,
});
const base: string = prefixed.base; // '/docs' — no trailing slash; '/' when absent

normalizeBase('/docs//'); // '/docs'
normalizeBase();          // '/'
const href = joinBase(prefixed.base, '/guides/install/'); // '/docs/guides/install/'
joinBase('/', '/guides/install/');                        // '/guides/install/' — the root adds nothing
// normalizeBase('/café') throws: its canonical form '/caf%C3%A9' holds a
// percent-escape, which Astro 7.4.1 cannot serve. Spell the prefix '/cafe'.
// --- end ---

export { base, chapter, href, published, sourceBody };
