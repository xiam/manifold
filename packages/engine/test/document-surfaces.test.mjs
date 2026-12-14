import { test } from 'node:test';
import assert from 'node:assert/strict';

// The document discovery and machine surfaces (#14): JSON-LD for undated
// documents, the document llms index and full text, raw-source endpoints, and
// how a site with both posts and documents composes them into one surface. Run
// against the built package through its exports map, with a catalog from the
// public `content` API — the same calls a consumer makes.
import { buildDocumentCatalog, findDocument, normalizeDocument } from '@maquinista-dev/manifold/content';
import { buildDocumentDiscovery, serializeJsonLd } from '@maquinista-dev/manifold/metadata';
import {
  renderDocumentLlmsFull,
  renderDocumentLlmsIndex,
  renderDocumentSource,
  renderFeed,
  renderLlmsFull,
  renderLlmsIndex,
} from '@maquinista-dev/manifold/surfaces';
import { referenceTargetsResolve, textStatesLicence } from '@maquinista-dev/manifold/verify';
// The declared peer that parses Markdown, so a link is judged the way a reader
// parses it rather than by the string an author hoped it was.
import { createProcessor } from '@mdx-js/mdx';

const ORIGIN = 'https://tool.example.dev';
const SITE = {
  site: ORIGIN,
  title: 'Tool',
  description: 'A   project site.',
  lang: 'en',
  contentLicense: {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    summary: ['Share and adapt, with attribution.'],
  },
};
const REGISTRY = {
  Callout: { htmlFallback: null, feedElement: 'aside', textFallback: (props) => `Note: ${props.text}` },
};

const doc = (collection, id, { format = '.md', body = `Body of ${id}.\n`, ...data } = {}) =>
  normalizeDocument(collection, {
    id,
    filePath: `src/content/${collection}/${id}${format}`,
    body,
    data: { title: `Title ${id}`, description: `About ${id}.`, draft: false, ...data },
  });

// Deliberately not alphabetical, so consumer order is observable.
const MANUAL = [
  doc('manual', 'zeta-intro', { body: '## Start\n\nRead me first.\n', updatedDate: new Date('2026-05-06T00:00:00Z') }),
  doc('manual', 'alpha-config', {
    format: '.mdx',
    body: 'import Callout from "../c";\n\nConfigure it.\n\n<Callout text="back up first" />\n\nDone.\n',
  }),
  doc('manual', 'secret', { draft: true, title: 'Draft chapter' }),
];
const EXAMPLES = [doc('examples', 'starter', { title: 'Starter project' })];
const GUIDES = [doc('guides', 'install')];

const catalogOf = (over = {}) =>
  buildDocumentCatalog({
    site: ORIGIN,
    collections: [
      { collection: 'manual', documents: MANUAL },
      { collection: 'examples', documents: EXAMPLES },
      { collection: 'guides', documents: GUIDES },
    ],
    resolvePath: (d) => `/${d.collection}/${d.id}/`,
    resolveSource: (d) =>
      d.collection === 'manual' ? { path: `/${d.collection}/${d.id}${d.sourceFormat}`, body: `RAW ${d.id}` } : undefined,
    resources: [
      { kind: 'local', id: 'zip', path: '/downloads/starter.zip', mediaType: 'application/zip', title: 'Starter kit' },
      { kind: 'external', id: 'spec', url: 'https://spec.example.org/v1', mediaType: 'text/html' },
    ],
    resolveResources: (d) => (d.id === 'starter' ? ['zip', 'spec'] : []),
    ...over,
  });

const post = (id, over = {}) => ({
  id,
  filePath: `content/${id}.md`,
  sourceFormat: '.md',
  body: `Post ${id}.\n`,
  title: `Post ${id}`,
  description: `About post ${id}.`,
  pubDate: new Date('2026-03-04T00:00:00.000Z'),
  tags: [],
  draft: false,
  placeholder: false,
  ...over,
});

/** Every `@type` and key anywhere in a JSON-LD tree. */
function walk(value, types = [], keys = []) {
  if (Array.isArray(value)) value.forEach((v) => walk(v, types, keys));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      keys.push(k);
      if (k === '@type') types.push(v);
      walk(v, types, keys);
    }
  }
  return { types, keys };
}

// --- metadata ----------------------------------------------------------------

const pageAt = (path, title = 'Page') => ({ url: new URL(path, ORIGIN), title, description: 'Desc' });
const ORG = { name: 'Tool Project', url: 'https://tool.example.dev/', logo: 'https://tool.example.dev/logo.png', sameAs: ['https://git.example.org/tool'] };

test('a TechArticle at an arbitrary /manual/ route: canonical, article OG, explicit organization', () => {
  const entry = findDocument(catalogOf(), { collection: 'manual', id: 'zeta-intro' });
  const record = buildDocumentDiscovery({
    page: pageAt(entry.path, entry.document.title),
    structuredData: { type: 'TechArticle', document: entry.document, organization: ORG },
    site: { title: 'Tool', lang: 'en' },
  });

  assert.equal(record.canonical.href, 'https://tool.example.dev/manual/zeta-intro/');
  assert.equal(record.openGraph.url.href, record.canonical.href);
  assert.equal(record.openGraph.type, 'article');
  assert.equal(record.openGraph.title, 'Title zeta-intro — Tool');
  assert.deepEqual(record.jsonLd, {
    '@context': 'https://schema.org',
    '@type': 'TechArticle',
    headline: 'Title zeta-intro',
    description: 'About zeta-intro.',
    dateModified: '2026-05-06T00:00:00.000Z',
    url: 'https://tool.example.dev/manual/zeta-intro/',
    mainEntityOfPage: { '@type': 'WebPage', '@id': 'https://tool.example.dev/manual/zeta-intro/' },
    inLanguage: 'en',
    author: { '@type': 'Organization', name: 'Tool Project', url: 'https://tool.example.dev/', logo: 'https://tool.example.dev/logo.png', sameAs: ['https://git.example.org/tool'] },
    publisher: { '@type': 'Organization', name: 'Tool Project', url: 'https://tool.example.dev/', logo: 'https://tool.example.dev/logo.png', sameAs: ['https://git.example.org/tool'] },
  });
});

test('an undated WebPage at an /examples/ route claims no person, no blog post and no date', () => {
  const entry = findDocument(catalogOf(), { collection: 'examples', id: 'starter' });
  const record = buildDocumentDiscovery({
    page: pageAt(entry.path),
    structuredData: { type: 'WebPage', document: entry.document },
    // A full SiteIdentity with a personal author is accepted, and ignored.
    site: { site: ORIGIN, title: 'Tool', lang: 'en', author: 'Somebody', contact: 'x@example.dev' },
  });

  assert.equal(record.canonical.href, 'https://tool.example.dev/examples/starter/');
  assert.equal(record.openGraph.type, 'website');
  assert.deepEqual(record.jsonLd, {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    name: 'Starter project',
    description: 'About starter.',
    url: 'https://tool.example.dev/examples/starter/',
    inLanguage: 'en',
  });
  const { types, keys } = walk(record.jsonLd);
  for (const forbidden of ['Person', 'BlogPosting', 'ProfilePage']) assert.ok(!types.includes(forbidden), forbidden);
  for (const forbidden of ['datePublished', 'dateModified', 'author', 'publisher']) assert.ok(!keys.includes(forbidden), forbidden);
  assert.doesNotMatch(serializeJsonLd(record), /Somebody|x@example\.dev/);
});

test('an organization narrows to what it actually claims, and refuses a wrong claim', () => {
  const build = (organization, type = 'WebPage') =>
    buildDocumentDiscovery({
      page: pageAt('/guides/install/'),
      structuredData: { type, document: { title: 'T', description: 'D' }, organization },
      site: { title: 'Tool', lang: 'en' },
    }).jsonLd;

  assert.deepEqual(build({ name: 'Org', url: '  ', sameAs: [] }).publisher, { '@type': 'Organization', name: 'Org' });
  assert.throws(() => build({ name: '  ' }), /organization\.name cannot be blank/);
  assert.throws(() => build({ name: 'Org', url: '/relative' }), /organization\.url "\/relative" is not an absolute URL/);
  assert.throws(() => build({ name: 'Org', logo: 'javascript:alert(1)' }), /organization\.logo .* is not an http\(s\) URL/);
  assert.throws(() => build({ name: 'Org', sameAs: ['ftp://x.example/'] }), /organization\.sameAs\[0\]/);
  // The type is chosen explicitly; there is no default.
  assert.throws(
    () =>
      buildDocumentDiscovery({
        page: pageAt('/a/'),
        structuredData: { document: { title: 'T', description: 'D' } },
        site: { title: 'Tool', lang: 'en' },
      }),
    /neither "WebPage" nor "TechArticle"/,
  );
  assert.throws(() => build(undefined, 'BlogPosting'), /neither "WebPage" nor "TechArticle"/);
  assert.throws(
    () =>
      buildDocumentDiscovery({
        page: pageAt('/a/'),
        structuredData: { type: 'WebPage', document: { title: 'T', description: 'D', updatedDate: new Date('nope') } },
        site: { title: 'Tool', lang: 'en' },
      }),
    /updatedDate, when present, must be a valid Date/,
  );
});

// --- the index ---------------------------------------------------------------

test('the document index lists published documents at their catalog URLs, in consumer order', async () => {
  const body = await renderDocumentLlmsIndex({
    catalog: catalogOf(),
    site: SITE,
    collectionTitles: { manual: 'Manual', examples: 'Examples' },
  }).text();

  assert.equal(
    body,
    [
      '# Tool',
      '',
      '> A project site.',
      '',
      "Every published document is listed at its own URL, in the site's reading order.",
      'A document whose Markdown source is published names it on a `Source:` line;',
      'a document without that line has no published source. Resources are linked,',
      'never included.',
      'https://tool.example.dev/llms-full.txt is every document in full, in one file.',
      '',
      'Content is licensed CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/',
      'Share and adapt, with attribution.',
      '',
      '## Manual',
      '',
      '- [Title zeta-intro](https://tool.example.dev/manual/zeta-intro/): About zeta-intro.',
      '  - Source: https://tool.example.dev/manual/zeta-intro.md',
      '- [Title alpha-config](https://tool.example.dev/manual/alpha-config/): About alpha-config.',
      '  - Source: https://tool.example.dev/manual/alpha-config.mdx',
      '',
      '## Examples',
      '',
      '- [Starter project](https://tool.example.dev/examples/starter/): About starter.',
      '  - Resource: [Starter kit](https://tool.example.dev/downloads/starter.zip) — application/zip',
      '  - Resource: [spec](https://spec.example.org/v1) — text/html',
      '',
      '## guides',
      '',
      '- [Title install](https://tool.example.dev/guides/install/): About install.',
      '',
    ].join('\n'),
  );

  // N5: the post raw-source rule is never stated for documents.
  assert.doesNotMatch(body, /in place of the trailing slash/);
  // Drafts are absent by title and by every path.
  assert.doesNotMatch(body, /Draft chapter|secret/);
  assert.deepEqual(textStatesLicence(body, 'llms.txt', { name: 'CC BY 4.0', deed: 'https://creativecommons.org/licenses/by/4.0/' }, 'test'), []);
});

test('a collection with only drafts is not listed, and an index needs no posts or profile', async () => {
  const catalog = buildDocumentCatalog({
    site: ORIGIN,
    collections: [{ collection: 'drafts', documents: [doc('drafts', 'wip', { draft: true })] }],
    resolvePath: (d) => `/drafts/${d.id}/`,
  });
  const body = await renderDocumentLlmsIndex({ catalog, site: SITE }).text();
  assert.doesNotMatch(body, /## drafts|wip/);
  assert.doesNotMatch(body, /## Posts/);
});

test('the document surfaces refuse inputs that would publish wrong URLs or headings', () => {
  assert.throws(
    () => renderDocumentLlmsIndex({ catalog: catalogOf(), site: { ...SITE, site: 'https://other.example.dev' } }),
    /is not the catalog's origin https:\/\/tool\.example\.dev/,
  );
  assert.throws(
    () => renderDocumentLlmsIndex({ catalog: catalogOf(), site: SITE, collectionTitles: { manaul: 'Manual' } }),
    /collectionTitles names "manaul", which is not a catalog collection/,
  );
  assert.throws(
    () => renderDocumentLlmsFull({ catalog: catalogOf(), site: SITE, registry: REGISTRY, collectionTitles: { manual: ' ' } }),
    /collectionTitles\["manual"\] cannot be blank/,
  );
});

// --- the full text -----------------------------------------------------------

test('the document full text flattens MDX through the registry, links resources, and claims no publication date', async () => {
  const body = await renderDocumentLlmsFull({
    catalog: catalogOf(),
    site: SITE,
    registry: REGISTRY,
    collectionTitles: { manual: 'Manual' },
  }).text();

  assert.match(body, /^# Tool\n\n> A project site\.\n\nEvery published document in full, in the site's reading order\. The index is at https:\/\/tool\.example\.dev\/llms\.txt\.\n/);
  assert.match(
    body,
    /---\n\n# Title zeta-intro\n\nCollection: Manual\nUpdated: 2026-05-06\nURL: https:\/\/tool\.example\.dev\/manual\/zeta-intro\/\nSource: https:\/\/tool\.example\.dev\/manual\/zeta-intro\.md\n\n## Start\n\nRead me first\.\n/,
  );
  // The component became what the registry says it means; its import is gone.
  assert.match(body, /Configure it\.\n\nNote: back up first\n\nDone\./);
  assert.doesNotMatch(body, /import Callout|<Callout/);
  // A resource is a link line, never its contents.
  assert.match(
    body,
    /# Starter project\n\nCollection: examples\nURL: https:\/\/tool\.example\.dev\/examples\/starter\/\nResource: \[Starter kit\]\(https:\/\/tool\.example\.dev\/downloads\/starter\.zip\) — application\/zip\nResource: \[spec\]\(https:\/\/spec\.example\.org\/v1\) — text\/html\n\nBody of starter\./,
  );
  // Consumer order, across and within collections.
  const order = ['zeta-intro', 'alpha-config', 'starter', 'install'].map((id) => body.indexOf(`# Title ${id}`.replace('Title starter', 'Starter project')));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.ok(order.every((i) => i > 0));
  assert.doesNotMatch(body, /Published:/);
  assert.doesNotMatch(body, /Draft chapter|secret/);
  assert.deepEqual(textStatesLicence(body, 'llms-full.txt', { name: 'CC BY 4.0', deed: 'https://creativecommons.org/licenses/by/4.0/' }, 'test'), []);
});

test('an MDX component without a registry entry is refused, never silently dropped', () => {
  const catalog = buildDocumentCatalog({
    site: ORIGIN,
    collections: [{ collection: 'guides', documents: [doc('guides', 'x', { format: '.mdx', body: 'Text.\n\n<Unknown />\n' })] }],
    resolvePath: (d) => `/guides/${d.id}/`,
  });
  assert.throws(
    () => renderDocumentLlmsFull({ catalog, site: SITE, registry: REGISTRY }),
    /guides\/x\.mdx: uses <Unknown> but it is not registered/,
  );
  const empty = { Callout: { ...REGISTRY.Callout, textFallback: () => '' } };
  const withCallout = buildDocumentCatalog({
    site: ORIGIN,
    collections: [{ collection: 'guides', documents: [doc('guides', 'y', { format: '.mdx', body: '<Callout text="t" />\n' })] }],
    resolvePath: (d) => `/guides/${d.id}/`,
  });
  assert.throws(() => renderDocumentLlmsFull({ catalog: withCallout, site: SITE, registry: empty }), /text fallback for <Callout> is empty/);
});

// --- mixed sites: posts and documents in one surface (N4) ---------------------

test('a site with posts and documents composes one index: documents first, then posts exactly as before', async () => {
  const posts = [post('newer', { pubDate: new Date('2026-04-01T00:00:00Z') }), post('older'), post('hidden', { draft: true })];
  const catalog = catalogOf({ reservedPaths: posts.flatMap((p) => [`/posts/${p.id}/`, `/posts/${p.id}.md`]) });
  const body = await renderDocumentLlmsIndex({ catalog, site: SITE, posts }).text();

  const legacy = await renderLlmsIndex({ posts: posts.filter((p) => !p.draft), site: SITE }).text();
  const legacyPosts = legacy.slice(legacy.indexOf('## Posts'));
  assert.ok(body.endsWith(legacyPosts), 'the posts section is the post-only renderer\'s, byte for byte');
  assert.ok(body.indexOf('## guides') < body.indexOf('## Posts'), 'documents come first');
  assert.ok(body.indexOf('/posts/newer/') < body.indexOf('/posts/older/'), 'posts keep the caller\'s order');
  // The post raw-source rule is stated, and it is scoped to posts.
  assert.match(body, /Every post's Markdown source is published at its own path with `\.md` or `\.mdx`\nin place of the trailing slash\.\nhttps:\/\/tool\.example\.dev\/llms-full\.txt is every document and post in full, in one file\./);
  assert.doesNotMatch(body, /hidden/, 'a draft post is dropped by the composed surface itself');
});

test('a site with posts and documents composes one full text: documents, then every post section unchanged', async () => {
  const posts = [post('newer'), post('older')];
  const body = await renderDocumentLlmsFull({ catalog: catalogOf(), site: SITE, registry: REGISTRY, posts }).text();
  const legacy = await renderLlmsFull({ posts, site: SITE, registry: REGISTRY }).text();
  const legacySections = legacy.slice(legacy.indexOf('---\n'));

  assert.ok(body.endsWith(legacySections), 'the post sections are the post-only renderer\'s, byte for byte');
  assert.ok(body.indexOf('# Title install') < body.indexOf('# Post newer'));
  assert.match(body, /in the site's reading order, then every published post, newest first\./);
});

test('a document and a post at one URL are refused, not deduplicated silently', () => {
  // The catalog was not told about the posts, so only the surface can catch it.
  const catalog = buildDocumentCatalog({
    site: ORIGIN,
    collections: [{ collection: 'guides', documents: [doc('guides', 'hello')] }],
    resolvePath: () => '/posts/hello/',
  });
  assert.throws(
    () => renderDocumentLlmsIndex({ catalog, site: SITE, posts: [post('Hello')] }),
    /posts\/Hello \("\/posts\/Hello\/"\) and guides\/hello \("\/posts\/hello\/"\) would be listed at one URL/,
  );
  assert.throws(
    () => renderDocumentLlmsFull({ catalog, site: SITE, registry: REGISTRY, posts: [post('hello')] }),
    /would be listed at one URL/,
  );
  // A post id no URL can carry is named, not reported as a bare path problem.
  assert.throws(
    () => renderDocumentLlmsIndex({ catalog: catalogOf(), site: SITE, posts: [post('a b')] }),
    /llms\.txt: posts\/a b: path "\/posts\/a b\/" contains whitespace/,
  );
});

// --- raw source ----------------------------------------------------------------

test('a document source is served at its declared endpoint with its verbatim bytes and truthful extension', async () => {
  const catalog = catalogOf();
  const mdx = findDocument(catalog, { collection: 'manual', id: 'alpha-config' });
  assert.equal(mdx.source.path, '/manual/alpha-config.mdx', 'the endpoint extension is the source format');
  const response = renderDocumentSource(mdx);
  assert.equal(response.headers.get('Content-Type'), 'text/markdown; charset=utf-8');
  assert.equal(await response.text(), 'RAW alpha-config');

  // No granted capability: no endpoint, never a guessed one.
  assert.throws(() => renderDocumentSource(findDocument(catalog, { collection: 'guides', id: 'install' })), /has no raw-source capability/);
  // A draft's source is not published, even though the catalog holds it.
  assert.throws(() => renderDocumentSource(findDocument(catalog, { collection: 'manual', id: 'secret' })), /manual\/secret: is a draft/);
});

// --- link destinations -------------------------------------------------------

/** Every link in a Markdown file, as a CommonMark parser reads it: text → destination. */
function parsedLinks(markdown) {
  const links = [];
  const visit = (node) => {
    if (node.type === 'link') links.push([node.children.map((c) => c.value ?? '').join(''), node.url]);
    for (const child of node.children ?? []) visit(child);
  };
  visit(createProcessor({ format: 'md' }).parse(markdown));
  return links;
}

test('every document and resource link parses back to the URL the catalog admitted', async () => {
  // Valid catalog input that a bare `(…)` destination cannot carry: parentheses
  // in a canonical path, an unbalanced `)` and a character-reference-shaped
  // query in an external URL.
  const catalog = buildDocumentCatalog({
    site: ORIGIN,
    collections: [{ collection: 'manual', documents: [doc('manual', 'intro', { title: 'Intro' })] }],
    resolvePath: () => '/manual/intro)/',
    resources: [
      { kind: 'local', id: 'kit', path: '/downloads/kit(1).zip', mediaType: 'application/zip' },
      { kind: 'external', id: 'spec', url: 'https://spec.example.org/v1)?x=y', mediaType: 'text/html' },
      { kind: 'external', id: 'ref', url: 'https://example.org/?a=1&copy;=2&#169;', mediaType: 'text/html' },
    ],
    resolveResources: () => ['kit', 'spec', 'ref'],
  });
  const expected = [
    ['Intro', 'https://tool.example.dev/manual/intro)/'],
    ['kit', 'https://tool.example.dev/downloads/kit(1).zip'],
    ['spec', 'https://spec.example.org/v1)?x=y'],
    ['ref', 'https://example.org/?a=1&copy;=2&#169;'],
  ];

  const index = await renderDocumentLlmsIndex({ catalog, site: SITE }).text();
  assert.deepEqual(parsedLinks(index), expected);
  const full = await renderDocumentLlmsFull({ catalog, site: SITE, registry: REGISTRY }).text();
  assert.deepEqual(parsedLinks(full), expected.slice(1), 'the full text links the resources the same way');
});

// --- under a site prefix (#28) ----------------------------------------------
//
// The catalog is built with a prefix and its paths stay prefix-free; every URL
// a surface or JSON-LD record emits carries the prefix. The site spells the
// prefix differently from the catalog on purpose: the two agree canonically.

import { assertEveryUrlPrefixed } from './prefixed-urls.mjs';

const KESTREL = { ...SITE, base: '/kestrel/' };
const kestrelCatalog = (over = {}) => catalogOf({ base: '/kestrel', ...over });

test('under a prefix, the document index carries the prefix in every document, source and local resource URL', async () => {
  const posts = [post('newer')];
  const catalog = kestrelCatalog({ reservedPaths: ['/posts/newer/', '/posts/newer.md'] });
  assert.equal(findDocument(catalog, { collection: 'manual', id: 'zeta-intro' }).path, '/manual/zeta-intro/', 'catalog paths stay prefix-free');

  const body = await renderDocumentLlmsIndex({ catalog, site: KESTREL, posts }).text();
  assert.deepEqual(assertEveryUrlPrefixed(body, ORIGIN, '/kestrel', 'llms.txt'), [
    'https://tool.example.dev/kestrel/llms-full.txt',
    'https://tool.example.dev/kestrel/manual/zeta-intro/',
    'https://tool.example.dev/kestrel/manual/zeta-intro.md',
    'https://tool.example.dev/kestrel/manual/alpha-config/',
    'https://tool.example.dev/kestrel/manual/alpha-config.mdx',
    'https://tool.example.dev/kestrel/examples/starter/',
    'https://tool.example.dev/kestrel/downloads/starter.zip',
    'https://tool.example.dev/kestrel/guides/install/',
    'https://tool.example.dev/kestrel/posts/newer/',
  ]);
  // An external resource keeps the URL it was admitted with.
  assert.match(body, /- Resource: \[spec\]\(https:\/\/spec\.example\.org\/v1\) — text\/html/);
});

test('under a prefix, the document full text carries the prefix in every URL, posts included', async () => {
  const body = await renderDocumentLlmsFull({ catalog: kestrelCatalog(), site: KESTREL, registry: REGISTRY, posts: [post('newer')] }).text();
  const found = assertEveryUrlPrefixed(body, ORIGIN, '/kestrel', 'llms-full.txt');
  for (const url of [
    'https://tool.example.dev/kestrel/llms.txt',
    'https://tool.example.dev/kestrel/manual/zeta-intro/',
    'https://tool.example.dev/kestrel/manual/zeta-intro.md',
    'https://tool.example.dev/kestrel/downloads/starter.zip',
    'https://tool.example.dev/kestrel/posts/newer/',
  ]) {
    assert.ok(found.includes(url), `llms-full.txt names ${url}`);
  }
});

test('a site and a catalog whose prefixes disagree are refused, naming both', () => {
  assert.throws(
    () => renderDocumentLlmsIndex({ catalog: kestrelCatalog(), site: { ...SITE, base: '/other' } }),
    /^Error: llms\.txt: site base "\/other" is not the catalog's base "\/kestrel", so its URLs would point at two prefixes$/,
  );
  // An absent prefix is the root, and the root is a prefix like any other.
  assert.throws(
    () => renderDocumentLlmsFull({ catalog: kestrelCatalog(), site: SITE, registry: REGISTRY }),
    /llms-full\.txt: site base "\/" is not the catalog's base "\/kestrel"/,
  );
  assert.throws(
    () => renderDocumentLlmsIndex({ catalog: catalogOf(), site: KESTREL }),
    /llms\.txt: site base "\/kestrel\/" is not the catalog's base "\/"/,
  );
  // A prefix the normaliser refuses is named as the site's.
  assert.throws(
    () => renderDocumentLlmsIndex({ catalog: kestrelCatalog(), site: { ...SITE, base: '/a b' } }),
    /^Error: llms\.txt: site base "\/a b"/,
  );
  // One prefix in two spellings agrees.
  assert.doesNotThrow(() => renderDocumentLlmsIndex({ catalog: kestrelCatalog(), site: { ...SITE, base: '/kestrel' } }));
});

test('under a prefix, a document JSON-LD record names the page at its prefixed URL', () => {
  const entry = findDocument(kestrelCatalog(), { collection: 'manual', id: 'zeta-intro' });
  // The page URL is the consumer's, as Astro hands it to the page: prefix included.
  const record = buildDocumentDiscovery({
    page: { url: new URL(`/kestrel${entry.path}`, ORIGIN), title: entry.document.title, description: 'Desc' },
    structuredData: { type: 'TechArticle', document: entry.document, organization: { name: 'Tool Project', url: 'https://org.example.org/' } },
    site: { title: 'Tool', lang: 'en' },
  });
  const found = assertEveryUrlPrefixed(serializeJsonLd(record), ORIGIN, '/kestrel', 'JSON-LD');
  assert.ok(found.every((url) => url === 'https://tool.example.dev/kestrel/manual/zeta-intro/'));
  // A caller-declared identity URL keeps its declared meaning.
  assert.equal(record.jsonLd.publisher.url, 'https://org.example.org/');
});

test('under a prefix holding a parenthesis, every post and document link parses back to its prefixed URL', async () => {
  // `normalizeBase` admits `(` and `)` in a prefix, literal or percent-encoded,
  // and a bare `(…)` destination cannot carry either. A whole-body string check
  // cannot see this; only parsing the Markdown the way a reader does can.
  for (const [base, prefix] of [
    ['/kestrel)', '/kestrel)'],
    ['/kestrel(', '/kestrel('],
    ['/kestrel%29', '/kestrel)'],
    ['/kestrel%28', '/kestrel('],
  ]) {
    const site = { ...SITE, base };
    const posts = [post('newer'), post('older')];
    const postLinks = [
      ['Post newer', `${ORIGIN}${prefix}/posts/newer/`],
      ['Post older', `${ORIGIN}${prefix}/posts/older/`],
    ];

    const postIndex = await renderLlmsIndex({ posts, site }).text();
    assert.deepEqual(parsedLinks(postIndex), postLinks, `${base}: the post-only index`);

    const catalog = catalogOf({ base, reservedPaths: ['/posts/newer/', '/posts/newer.md', '/posts/older/', '/posts/older.md'] });
    const index = await renderDocumentLlmsIndex({ catalog, site, posts }).text();
    assert.deepEqual(
      parsedLinks(index),
      [
        ['Title zeta-intro', `${ORIGIN}${prefix}/manual/zeta-intro/`],
        ['Title alpha-config', `${ORIGIN}${prefix}/manual/alpha-config/`],
        ['Starter project', `${ORIGIN}${prefix}/examples/starter/`],
        ['Starter kit', `${ORIGIN}${prefix}/downloads/starter.zip`],
        ['spec', 'https://spec.example.org/v1'],
        ['Title install', `${ORIGIN}${prefix}/guides/install/`],
        ...postLinks,
      ],
      `${base}: the document and post index`,
    );
  }
});

test('the feed and link verification agree on which content links leave the prefix', async () => {
  // Two halves of one rule (#28, #29): verification resolves a link against its
  // page's prefixed URL and reports one outside the prefix; the feed resolves
  // the same link against the same URL and publishes what it resolved to. For
  // every href, a link verification passes stays under the prefix in the feed,
  // and one it reports leaves the prefix in the feed too — the feed neither
  // repairs nor breaks a link.
  const catalog = kestrelCatalog();
  const from = { path: '/posts/first/' };
  const cases = [
    ['../other/', false],
    ['./img.webp', false],
    ['#section', false],
    ['/kestrel/about/', false],
    ['/kestrel', false],
    ['/about/', true],
    ['/kestrel-old/x/', true],
    ['../../../outside/', true],
  ];
  for (const [href, outside] of cases) {
    const findings = referenceTargetsResolve(catalog, [{ source: 'posts/first', from, target: { kind: 'href', href } }], {
      inventory: [],
    });
    const reported = findings.some((f) => f.detail.includes('outside the site prefix'));
    assert.equal(reported, outside, `verification of ${href}`);

    const xml = await (
      await renderFeed({ posts: [post('first')], site: KESTREL, registry: REGISTRY, renderBody: () => `<p><a href="${href}">x</a></p>` })
    ).text();
    const resolved = new URL(xml.match(/href=&quot;([^&]+)&quot;/)[1]);
    const left = resolved.origin !== ORIGIN || !(resolved.pathname === '/kestrel' || resolved.pathname.startsWith('/kestrel/'));
    assert.equal(left, outside, `the feed resolves ${href} to ${resolved.href}`);
  }
});
