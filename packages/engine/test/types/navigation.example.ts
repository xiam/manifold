// The examples in docs/reference/navigation.md, type-checked. Each fenced block
// in that file is a verbatim excerpt of this one.

// --- example: tree ---
import type { MarkdownHeading } from 'astro';
import {
  adjacentDocuments,
  breadcrumbs,
  buildDocumentCatalog,
  buildNavigation,
  normalizeDocument,
  tableOfContents,
  type NavigationItem,
  type NavigationNode,
} from '@maquinista-dev/manifold/content';
import {
  catalogOutputsEmitted,
  draftOutputsAbsent,
  navigationReferences,
  referenceTargetsResolve,
  type Finding,
  type StructuredReference,
} from '@maquinista-dev/manifold/verify';

const page = (collection: string, id: string, title: string, draft = false) =>
  normalizeDocument(collection, {
    id, filePath: `src/content/${collection}/${id}.md`, body: `# ${title}\n`,
    data: { title, description: `${title}.`, draft },
  });

const catalog = buildDocumentCatalog({
  site: 'https://tool.example.dev',
  collections: [
    { collection: 'guides', documents: [page('guides', 'install', 'Install'), page('guides', 'faq', 'FAQ')] },
    { collection: 'manual', documents: [page('manual', 'intro', 'Introduction'),
      page('manual', 'config', 'Configuration'), page('manual', 'next', 'Coming soon', true)] },
  ],
  resolvePath: (doc) => `/${doc.collection}/${doc.id}/`,
  resources: [
    { kind: 'local', id: 'starter', path: '/downloads/starter.zip', mediaType: 'application/zip', title: 'Starter kit' },
  ],
});

// The consumer's tree: explicit, ordered, and checked against the catalog.
const tree: NavigationNode[] = [
  { kind: 'group', label: 'Get started', children: [
    { kind: 'document', collection: 'guides', id: 'install' },
    { kind: 'resource', id: 'starter' },
  ] },
  { kind: 'group', label: 'Manual', children: [
    { kind: 'document', collection: 'manual', id: 'intro' },
    { kind: 'document', collection: 'manual', id: 'config', label: 'Configuring' },
  ] },
];
const nav = buildNavigation(catalog, tree);
// guides/faq is published and unlisted: legal, with no previous/next.
// manual/next is a draft: placing it would be refused.
// --- end ---

// --- example: layout ---
// A sidebar renders nav.items however the consumer likes; this is one way.
const sidebar = (items: readonly NavigationItem[]): string =>
  items.map((item) => (item.kind === 'group'
    ? `<li>${item.label}<ul>${sidebar(item.children)}</ul></li>`
    : `<li><a href="${item.href}">${item.label}</a></li>`)).join('');

const here = { collection: 'manual', id: 'intro' };
const trail = breadcrumbs(nav, here); // Manual › Introduction
const { previous, next } = adjacentDocuments(nav, here); // guides/install, manual/config
const previousHref: string | undefined = previous?.href; // '/guides/install/' — the download is skipped
// --- end ---

// --- example: toc ---
// In the page route: const { headings } = await render(entry);
const headings: MarkdownHeading[] = [
  { depth: 2, slug: 'requirements', text: 'Requirements' },
  { depth: 3, slug: 'node', text: 'Node' },
  { depth: 2, slug: 'steps', text: 'Steps' },
];
const toc = tableOfContents(headings, { minDepth: 2, maxDepth: 3 });
const firstChild: string | undefined = toc[0]?.children[0]?.id; // 'node' — Astro's id, not a re-slug
// --- end ---

// --- example: verify ---
// The consumer lists its own build output (a directory walk of dist/).
const inventory = ['guides/install/index.html', 'guides/faq/index.html', 'manual/intro/index.html',
  'manual/config/index.html', 'downloads/starter.zip'];
// Structured references the consumer keeps in data, e.g. a frontmatter `related:` list.
const related: StructuredReference[] = [
  { source: 'guides/faq related', target: { kind: 'document', collection: 'guides', id: 'install', fragment: 'steps' } },
  { source: 'guides/faq related', target: { kind: 'href', href: 'https://spec.example.org/#section-2' } },
  // A document-relative href resolves against the page it is written on, named in `from`.
  { source: 'guides/faq related', from: { collection: 'guides', id: 'faq' }, target: { kind: 'href', href: '../install/#steps' } },
];
const findings: Finding[] = [
  ...catalogOutputsEmitted(catalog, inventory),
  ...draftOutputsAbsent(catalog, inventory),
  ...referenceTargetsResolve(catalog, [...navigationReferences(nav), ...related], {
    inventory,
    renderedIds: (doc) => (doc.collection === 'guides' && doc.id === 'install' ? ['requirements', 'steps'] : undefined),
  }),
];
// The caller decides what a finding means: fail the build, collect, or print.
if (findings.length > 0) throw new Error(findings.map((f) => `${f.where}: ${f.detail}`).join('\n'));
// --- end ---

export { firstChild, previousHref, sidebar, trail, next };
