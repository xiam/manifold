import { test } from 'node:test';
import assert from 'node:assert/strict';

// Document navigation, the table of contents, and the reference-integrity checks
// (#13), exercised through the published `/content` and `/verify` entrypoints
// with synthetic documents and no Astro runtime.
import {
  normalizeDocument,
  buildDocumentCatalog,
  buildNavigation,
  breadcrumbs,
  adjacentDocuments,
  tableOfContents,
} from '@maquinista-dev/manifold/content';
import {
  catalogOutputsEmitted,
  draftOutputsAbsent,
  navigationReferences,
  referenceTargetsResolve,
  draftFileEmitted,
} from '@maquinista-dev/manifold/verify';

const SITE = 'https://docs.example.dev';

const doc = (collection, id, over = {}) =>
  normalizeDocument(collection, {
    id,
    filePath: `src/content/${collection}/${id}.md`,
    body: `# ${id}\n`,
    data: { title: over.title ?? `Title ${id}`, description: `about ${id}`, draft: over.draft ?? false },
  });

/**
 * Two collections. `manual/secret` is a draft whose id is a prefix of the
 * published `manual/secret-sauce`; `guides/unlisted` is published but in no tree.
 */
const catalog = buildDocumentCatalog({
  site: SITE,
  collections: [
    { collection: 'guides', documents: [doc('guides', 'install'), doc('guides', 'configure'), doc('guides', 'unlisted')] },
    {
      collection: 'manual',
      documents: [
        doc('manual', 'intro'),
        doc('manual', 'secret-sauce'),
        doc('manual', 'secret', { draft: true }),
        doc('manual', 'appendix'),
      ],
    },
  ],
  resolvePath: (d) => `/${d.collection}/${d.id}/`,
  resolveSource: (d) => ({ path: `/${d.collection}/${d.id}.md`, body: d.body }),
  resources: [
    { kind: 'local', id: 'starter', path: '/downloads/starter.zip', mediaType: 'application/zip', title: 'Starter kit' },
    { kind: 'external', id: 'spec', url: 'https://spec.example.org/', mediaType: 'text/html' },
  ],
});

/** A nested tree across both collections, with resources between documents. */
const tree = [
  {
    kind: 'group',
    label: 'Guides',
    children: [
      { kind: 'document', collection: 'guides', id: 'install' },
      { kind: 'resource', id: 'starter' },
      { kind: 'document', collection: 'guides', id: 'configure', label: 'Configuring' },
    ],
  },
  {
    kind: 'group',
    label: 'Manual',
    children: [
      { kind: 'document', collection: 'manual', id: 'intro' },
      {
        kind: 'group',
        label: 'Deep dives',
        children: [
          { kind: 'document', collection: 'manual', id: 'secret-sauce' },
          { kind: 'resource', id: 'spec', label: 'The specification' },
        ],
      },
      { kind: 'document', collection: 'manual', id: 'appendix' },
    ],
  },
];

const nav = buildNavigation(catalog, tree);
const id = (collection, i) => ({ collection, id: i });

/** Assert a build throws with a message matching every pattern. */
const refused = (build, ...patterns) =>
  assert.throws(build, (error) => {
    for (const pattern of patterns) assert.match(error.message, pattern);
    return true;
  });

// --- The tree ------------------------------------------------------------------

test('a nested two-collection tree resolves in declared order', () => {
  assert.deepEqual(
    nav.items.map((i) => [i.kind, i.label]),
    [['group', 'Guides'], ['group', 'Manual']],
  );
  const guides = nav.items[0];
  assert.deepEqual(
    guides.children.map((c) => [c.kind, c.label, c.href]),
    [
      ['document', 'Title install', '/guides/install/'],
      ['resource', 'Starter kit', '/downloads/starter.zip'],
      ['document', 'Configuring', '/guides/configure/'],
    ],
  );
  const deep = nav.items[1].children[1];
  assert.equal(deep.label, 'Deep dives');
  assert.deepEqual(deep.children.map((c) => c.href), ['/manual/secret-sauce/', 'https://spec.example.org/']);
  assert.equal(nav.items[0].children[0].entry.document.collection, 'guides');
});

test('the sequence is the document leaves in depth-first order; resources are not in it', () => {
  assert.deepEqual(
    nav.sequence.map((d) => d.href),
    ['/guides/install/', '/guides/configure/', '/manual/intro/', '/manual/secret-sauce/', '/manual/appendix/'],
  );
});

test('the navigation is frozen at every level it owns', () => {
  assert.ok(Object.isFrozen(nav));
  assert.ok(Object.isFrozen(nav.items));
  assert.ok(Object.isFrozen(nav.items[1].children[1].children));
  assert.ok(Object.isFrozen(nav.sequence[0]));
  assert.ok(Object.isFrozen(breadcrumbs(nav, id('manual', 'secret-sauce'))));
});

test('breadcrumbs follow the explicit tree', () => {
  assert.deepEqual(breadcrumbs(nav, id('manual', 'secret-sauce')), [
    { kind: 'group', label: 'Manual' },
    { kind: 'group', label: 'Deep dives' },
    { kind: 'document', label: 'Title secret-sauce', href: '/manual/secret-sauce/' },
  ]);
  assert.deepEqual(breadcrumbs(nav, id('guides', 'configure')).at(-1), {
    kind: 'document',
    label: 'Configuring',
    href: '/guides/configure/',
  });
});

test('previous/next crosses group boundaries and never lands on a resource', () => {
  const { previous, next } = adjacentDocuments(nav, id('guides', 'configure'));
  assert.equal(previous.href, '/guides/install/'); // the starter download between them is skipped
  assert.equal(next.href, '/manual/intro/'); // into the next group
  assert.deepEqual(Object.keys(adjacentDocuments(nav, id('guides', 'install'))), ['next']);
  assert.deepEqual(Object.keys(adjacentDocuments(nav, id('manual', 'appendix'))), ['previous']);
  // An external reference between two documents is not adjacent either.
  assert.equal(adjacentDocuments(nav, id('manual', 'secret-sauce')).next.href, '/manual/appendix/');
});

test('an unlisted published document is legal: no previous/next, a breadcrumb chain of itself', () => {
  assert.deepEqual(adjacentDocuments(nav, id('guides', 'unlisted')), {});
  assert.deepEqual(breadcrumbs(nav, id('guides', 'unlisted')), [
    { kind: 'document', label: 'Title unlisted', href: '/guides/unlisted/' },
  ]);
  assert.throws(() => breadcrumbs(nav, id('guides', 'nope')), /unknown document "guides\/nope"/);
  assert.throws(() => adjacentDocuments({ ...nav }, id('guides', 'install')), /not a navigation built by buildNavigation/);
});

test('the excluded draft cannot be placed', () => {
  refused(
    () => buildNavigation(catalog, [{ kind: 'document', collection: 'manual', id: 'secret' }]),
    /references draft document "manual\/secret"/,
  );
});

test('unknown targets are refused: a missing document and a missing download', () => {
  refused(
    () =>
      buildNavigation(catalog, [
        { kind: 'document', collection: 'guides', id: 'missing' },
        { kind: 'resource', id: 'missing-download' },
      ]),
    /navigation refused \(2\)/,
    /\[0\]: references unknown document "guides\/missing"/,
    /\[1\]: references unknown resource "missing-download"/,
  );
});

test('a document placed twice is refused — one breadcrumb chain per document', () => {
  refused(
    () =>
      buildNavigation(catalog, [
        { kind: 'document', collection: 'guides', id: 'install' },
        { kind: 'group', label: 'Again', children: [{ kind: 'document', collection: 'guides', id: 'install' }] },
      ]),
    /navigation › Again \[0\]: places document "guides\/install" a second time/,
  );
});

test('a cyclic tree is refused, including a group reused inside itself', () => {
  const loop = { kind: 'group', label: 'Loop', children: [] };
  loop.children.push({ kind: 'document', collection: 'guides', id: 'install' }, loop);
  refused(() => buildNavigation(catalog, [loop]), /group "Loop" contains itself/);

  const outer = { kind: 'group', label: 'Outer', children: [] };
  const inner = { kind: 'group', label: 'Inner', children: [outer] };
  outer.children.push(inner);
  refused(() => buildNavigation(catalog, [outer]), /navigation › Outer › Inner \[0\]: group "Outer" contains itself/);
});

test('malformed nodes are refused, every problem in one error', () => {
  refused(
    () =>
      buildNavigation(catalog, [
        { kind: 'link', href: '/x/' },
        { kind: 'group', children: [] },
        { kind: 'group', label: 'No children' },
        { kind: 'resource', id: 'spec' }, // the external resource has no title
        { kind: 'document', collection: 'guides', id: 'install', label: '' },
        null,
      ]),
    /navigation refused \(6\)/,
    /kind "link" is not "group", "document" or "resource"/,
    /a group needs a non-blank label/,
    /navigation › No children: children must be an array/,
    /resource "spec" has no title, so the node needs a label/,
    /label, when present, must be a non-blank string/,
    /\[5\]: is not a navigation node/,
  );
});

test('two distinct layouts render the same navigation without changing the engine', () => {
  // Layout A: a nested sidebar of lists, groups as headings, downloads marked.
  const sidebar = (items) =>
    `<ul>${items
      .map((i) =>
        i.kind === 'group'
          ? `<li><strong>${i.label}</strong>${sidebar(i.children)}</li>`
          : i.kind === 'document'
            ? `<li><a href="${i.href}">${i.label}</a></li>`
            : `<li><a href="${i.href}" download>${i.label} (${i.resource.mediaType})</a></li>`,
      )
      .join('')}</ul>`;
  // Layout B: a flat one-line trail and pager, no tree at all.
  const pager = (identity) => {
    const trail = breadcrumbs(nav, identity).map((c) => (c.href ? `[${c.label}](${c.href})` : c.label));
    const { previous, next } = adjacentDocuments(nav, identity);
    return `${trail.join(' / ')} | ${previous ? `< ${previous.label}` : ''} ${next ? `${next.label} >` : ''}`.trim();
  };

  assert.equal(
    sidebar(nav.items),
    '<ul><li><strong>Guides</strong><ul><li><a href="/guides/install/">Title install</a></li>' +
      '<li><a href="/downloads/starter.zip" download>Starter kit (application/zip)</a></li>' +
      '<li><a href="/guides/configure/">Configuring</a></li></ul></li><li><strong>Manual</strong><ul>' +
      '<li><a href="/manual/intro/">Title intro</a></li><li><strong>Deep dives</strong><ul>' +
      '<li><a href="/manual/secret-sauce/">Title secret-sauce</a></li>' +
      '<li><a href="https://spec.example.org/" download>The specification (text/html)</a></li></ul></li>' +
      '<li><a href="/manual/appendix/">Title appendix</a></li></ul></li></ul>',
  );
  assert.equal(
    pager(id('manual', 'intro')),
    'Manual / [Title intro](/manual/intro/) | < Configuring Title secret-sauce >',
  );
});

// --- Table of contents -----------------------------------------------------------

/** Headings exactly as Astro's render(entry) returns them. */
const headings = [
  { depth: 1, slug: 'title', text: 'Title' },
  { depth: 2, slug: 'install', text: 'Install' },
  { depth: 4, slug: 'from-source', text: 'From source' },
  { depth: 3, slug: 'npm', text: 'npm' },
  { depth: 2, slug: 'café', text: 'Café' },
];

test('the TOC preserves rendered ids and order, and nests under the nearest shallower heading', () => {
  const toc = tableOfContents(headings);
  assert.deepEqual(
    toc.map((e) => e.id),
    ['title'],
  );
  const install = toc[0].children[0];
  assert.equal(install.id, 'install');
  // h4 then h3: both nest under the h2, the skipped level neither drops nor reparents.
  assert.deepEqual(install.children.map((e) => [e.id, e.depth]), [['from-source', 4], ['npm', 3]]);
  assert.equal(toc[0].children[1].id, 'café'); // the id Astro rendered, not a re-slug
  assert.ok(Object.isFrozen(toc) && Object.isFrozen(install.children));
});

test('the consumer chooses the heading-depth range', () => {
  const toc = tableOfContents(headings, { minDepth: 2, maxDepth: 3 });
  assert.deepEqual(
    toc.map((e) => [e.id, e.children.map((c) => c.id)]),
    [['install', ['npm']], ['café', []]],
  );
  refused(() => tableOfContents(headings, { minDepth: 4, maxDepth: 2 }), /minDepth <= maxDepth/);
  refused(() => tableOfContents(headings, { maxDepth: 7 }), /two integers in 1–6/);
});

test('a duplicate heading id is refused wherever it sits, whatever the range', () => {
  refused(
    () =>
      tableOfContents(
        [...headings, { depth: 5, slug: 'install', text: 'Install again' }, { depth: 0, slug: '', text: 'x' }],
        { minDepth: 2, maxDepth: 2 },
      ),
    /table of contents refused \(3\)/,
    /heading \[5\]: id "install" duplicates heading \[1\]/,
    /heading \[6\]: depth 0 is not an integer/,
    /heading \[6\]: id "" is blank/,
  );
});

// --- Build-output checks -------------------------------------------------------------

/** A complete build of the catalog above, as a directory walk would list it. */
const built = [
  'guides/install/index.html',
  'guides/install.md',
  'guides/configure/index.html',
  'guides/configure.md',
  'guides/unlisted/index.html',
  'guides/unlisted.md',
  'manual/intro.html', // file build format — also a page
  'manual/intro.md',
  'manual/secret-sauce/index.html',
  'manual/secret-sauce.md',
  'manual/appendix/index.html',
  'manual/appendix.md',
  'downloads/starter.zip',
];

test('catalogOutputsEmitted passes a complete build and names each missing page, source and download', () => {
  assert.deepEqual(catalogOutputsEmitted(catalog, built), []);
  // A Windows walk and a leading slash read the same.
  assert.deepEqual(catalogOutputsEmitted(catalog, built.map((f) => `\\${f.replaceAll('/', '\\')}`)), []);

  const partial = built.filter(
    (f) => !['guides/configure/index.html', 'manual/appendix.md', 'downloads/starter.zip'].includes(f),
  );
  assert.deepEqual(catalogOutputsEmitted(catalog, partial), [
    {
      guideline: 'Reference integrity',
      where: 'guides/configure',
      detail:
        'page "/guides/configure/" was not emitted — expected "guides/configure/index.html" or "guides/configure.html" in the build output',
    },
    {
      guideline: 'Reference integrity',
      where: 'manual/appendix',
      detail: 'raw source "/manual/appendix.md" was not emitted — expected "manual/appendix.md" in the build output',
    },
    {
      guideline: 'Reference integrity',
      where: 'resource "starter"',
      detail:
        'local file "/downloads/starter.zip" was not emitted — expected "downloads/starter.zip" in the build output',
    },
  ]);
});

test('draftOutputsAbsent uses exact resolved paths: a similarly named published page is not a leak', () => {
  // manual/secret-sauce/index.html and manual/secret-sauce.md contain "secret".
  assert.deepEqual(draftOutputsAbsent(catalog, built), []);
  const leaked = draftOutputsAbsent(catalog, [...built, 'manual/secret.html', '/manual/secret.md']);
  assert.deepEqual(
    leaked.map((f) => [f.guideline, f.where]),
    [
      ['Draft exclusion', 'manual/secret.html'],
      ['Draft exclusion', 'manual/secret.md'],
    ],
  );
  assert.match(leaked[0].detail, /page of draft document "manual\/secret" \("\/manual\/secret\/"\)/);
  assert.match(leaked[1].detail, /raw source of draft document "manual\/secret"/);
});

test('the existing slug-based draftFileEmitted is unchanged', () => {
  assert.equal(draftFileEmitted('posts/notes-on-drafts/index.html', ['drafts']).length, 0);
  assert.equal(draftFileEmitted('posts/drafts.md', ['drafts']).length, 1);
});

test('percent-encoded catalog paths are compared with the decoded names a build writes', () => {
  const unicode = buildDocumentCatalog({
    site: SITE,
    collections: [{ collection: 'guides', documents: [doc('guides', 'café'), doc('guides', 'draft', { draft: true })] }],
    resolvePath: (d) => (d.draft ? '/brouillon/é/' : '/café/'),
  });
  assert.deepEqual(catalogOutputsEmitted(unicode, ['café/index.html']), []);
  // A decomposed (NFD) name from the file system still matches.
  assert.deepEqual(catalogOutputsEmitted(unicode, ['café/index.html']), []);
  assert.equal(draftOutputsAbsent(unicode, ['brouillon/é/index.html']).length, 1);
});

// --- Structured references -------------------------------------------------------------

const ids = new Map([
  ['guides/install', ['install', 'requirements', 'café']],
  ['manual/intro', ['intro']],
]);
const check = (references, inventory = built) =>
  referenceTargetsResolve(catalog, references, {
    inventory,
    renderedIds: (d) => ids.get(`${d.collection}/${d.id}`),
  });
const ref = (target) => ({ source: 'guides/configure related', target });

test('navigation references resolve over a complete build, and name their place in the tree', () => {
  const references = navigationReferences(nav);
  assert.equal(references.length, 7);
  assert.deepEqual(references[3], {
    source: 'navigation › Manual › Title intro',
    target: { kind: 'document', collection: 'manual', id: 'intro' },
  });
  assert.equal(navigationReferences(nav, 'sidebar')[1].source, 'sidebar › Guides › Starter kit');
  assert.deepEqual(check(references), []);
});

test('a missing download and a missing page are reported against the navigation leaf that links them', () => {
  const findings = check(
    navigationReferences(nav),
    built.filter((f) => f !== 'downloads/starter.zip' && f !== 'manual/secret-sauce/index.html'),
  );
  assert.deepEqual(
    findings.map((f) => [f.where, f.detail]),
    [
      [
        'navigation › Guides › Starter kit',
        'resource reference "starter": local file "/downloads/starter.zip" was not emitted — expected "downloads/starter.zip"',
      ],
      [
        'navigation › Manual › Deep dives › Title secret-sauce',
        'document reference "manual/secret-sauce": page "/manual/secret-sauce/" of "manual/secret-sauce" was not emitted — ' +
          'expected "manual/secret-sauce/index.html" or "manual/secret-sauce.html"',
      ],
    ],
  );
});

test('a valid fragment passes and a missing fragment is reported, when rendered ids are supplied', () => {
  assert.deepEqual(
    check([
      ref({ kind: 'document', collection: 'guides', id: 'install', fragment: 'requirements' }),
      ref({ kind: 'href', href: '/guides/install/#requirements' }),
      ref({ kind: 'href', href: '/guides/install/#caf%C3%A9' }), // percent-encoded fragment, decoded
      ref({ kind: 'href', href: `${SITE}/guides/install#install` }), // own origin, no trailing slash
      // No ids supplied for this document, so its fragment is not checked.
      ref({ kind: 'document', collection: 'guides', id: 'configure', fragment: 'anything' }),
    ]),
    [],
  );
  const findings = check([
    ref({ kind: 'document', collection: 'guides', id: 'install', fragment: 'nope' }),
    ref({ kind: 'href', href: '/manual/intro/#gone' }),
    ref({ kind: 'href', href: '/manual/intro/#' }),
    ref({ kind: 'href', href: `${SITE}/manual/intro/#` }),
    ref({ kind: 'href', href: '/manual/intro.html#gone' }), // the page named by its emitted output file
  ]);
  assert.deepEqual(
    findings.map((f) => f.detail),
    [
      'document reference "guides/install#nope": "guides/install" rendered no element with id "nope"',
      'link "/manual/intro/#gone": "manual/intro" rendered no element with id "gone"',
      'link "/manual/intro/#" has an empty fragment',
      `link "${SITE}/manual/intro/#" has an empty fragment`,
      'link "/manual/intro.html#gone": "manual/intro" rendered no element with id "gone"',
    ],
  );
  assert.ok(findings.every((f) => f.where === 'guides/configure related' && f.guideline === 'Reference integrity'));
});

test('references to drafts and unknown targets are reported', () => {
  assert.deepEqual(
    check([
      ref({ kind: 'document', collection: 'manual', id: 'secret' }),
      ref({ kind: 'href', href: '/manual/secret/' }),
      ref({ kind: 'href', href: '/manual/secret.html' }),
      ref({ kind: 'document', collection: 'guides', id: 'missing' }),
      ref({ kind: 'resource', id: 'missing-download' }),
      ref({ kind: 'href', href: '/downloads/missing.zip' }),
    ]).map((f) => f.detail),
    [
      'document reference "manual/secret" points at draft document "manual/secret" — a draft is never published, so the link is dead',
      'link "/manual/secret/" points at draft document "manual/secret" — a draft is never published, so the link is dead',
      'link "/manual/secret.html" points at draft document "manual/secret" — a draft is never published, so the link is dead',
      'document reference "guides/missing" names no catalog document',
      'resource reference "missing-download" names no admitted resource',
      'link "/downloads/missing.zip" names nothing in the build output — expected "downloads/missing.zip" or ' +
        '"downloads/missing.zip.html" or "downloads/missing.zip/index.html"',
    ],
  );
});

test('local hrefs to sources, resources and non-catalog files check the exact file', () => {
  assert.deepEqual(
    check([
      ref({ kind: 'href', href: '/guides/install.md' }),
      ref({ kind: 'href', href: '/downloads/starter.zip' }),
      ref({ kind: 'href', href: '/' }), // not a catalog page; index.html below
      ref({ kind: 'href', href: '/llms.txt' }),
    ], [...built, 'index.html', 'llms.txt']),
    [],
  );
  assert.deepEqual(
    check([ref({ kind: 'href', href: '/guides/install.md' })], built.filter((f) => f !== 'guides/install.md')).map(
      (f) => f.detail,
    ),
    ['link "/guides/install.md": raw source of document "guides/install" was not emitted — expected "guides/install.md"'],
  );
});

test('external https links are syntax-checked only and never fetched', () => {
  // Nothing in this inventory relates to them; a well-formed https URL passes regardless.
  assert.deepEqual(
    check([ref({ kind: 'href', href: 'https://elsewhere.example.org/a/b?c=d#e' }), ref({ kind: 'resource', id: 'spec' })], []),
    [],
  );
  assert.deepEqual(
    check([
      ref({ kind: 'href', href: 'http://elsewhere.example.org/' }),
      ref({ kind: 'href', href: 'https://user:pw@elsewhere.example.org/' }),
      ref({ kind: 'href', href: 'mailto:someone@example.org' }),
    ]).map((f) => f.detail),
    [
      'link "http://elsewhere.example.org/" is not https: (http:)',
      'link "https://user:pw@elsewhere.example.org/" carries credentials',
      'link "mailto:someone@example.org" is not https: (mailto:)',
    ],
  );
});

test('malformed local hrefs are reported, not guessed at', () => {
  assert.deepEqual(
    check([
      ref({ kind: 'href', href: 'guides/install/' }),
      ref({ kind: 'href', href: '//evil.example/' }),
      ref({ kind: 'href', href: '/guides/install/?x=1' }),
      ref({ kind: 'href', href: '/guides/../manual/intro/' }),
      ref({ kind: 'href', href: '/a%zz/' }),
      ref({ kind: 'href', href: '/a b/' }),
      ref({ kind: 'href', href: '' }),
      ref({ kind: 'link', href: '/x/' }),
    ]).map((f) => f.detail),
    [
      // Document-relative since #29: well-formed, but this reference names no `from` page to resolve against.
      'link "guides/install/" is relative and needs a source page (`from`) to resolve against',
      'link "//evil.example/" is neither site-root-relative nor an absolute https: URL',
      'link "/guides/install/?x=1" carries a query; a static page is selected by its path',
      'link "/guides/../manual/intro/" is not in canonical URL form — the URL parser reads it as "/manual/intro/"',
      'link "/a%zz/" has a malformed percent-escape',
      'link "/a b/" is not in canonical URL form — the URL parser reads it as "/a%20b/"',
      'link "" is empty',
      'reference kind "link" is not "document", "resource" or "href"',
    ],
  );
});

test('a link naming one output file requires that exact file, not the other build format', () => {
  // guides/install is emitted as guides/install/index.html; manual/intro as manual/intro.html.
  assert.deepEqual(
    check([
      ref({ kind: 'href', href: '/guides/install/index.html#requirements' }),
      ref({ kind: 'href', href: '/manual/intro.html#intro' }),
      ref({ kind: 'href', href: `${SITE}/guides/install/index.html` }),
    ]),
    [],
  );
  assert.deepEqual(
    check([
      ref({ kind: 'href', href: '/guides/install.html#requirements' }),
      ref({ kind: 'href', href: '/manual/intro/index.html#intro' }),
      ref({ kind: 'href', href: `${SITE}/guides/install.html` }),
      ref({ kind: 'href', href: '/guides/install/index.html/' }), // a directory under a file is not the file
    ]).map((f) => f.detail),
    [
      'link "/guides/install.html#requirements": page "/guides/install/" of "guides/install" was not emitted — expected "guides/install.html"',
      'link "/manual/intro/index.html#intro": page "/manual/intro/" of "manual/intro" was not emitted — expected "manual/intro/index.html"',
      `link "${SITE}/guides/install.html": page "/guides/install/" of "guides/install" was not emitted — expected "guides/install.html"`,
      'link "/guides/install/index.html/" names nothing in the build output — expected ' +
        '"guides/install/index.html/index.html" or "guides/install/index.html.html"',
    ],
  );
  // Fragments are still checked against the named file's document.
  assert.deepEqual(
    check([ref({ kind: 'href', href: '/guides/install/index.html#nope' })]).map((f) => f.detail),
    ['link "/guides/install/index.html#nope": "guides/install" rendered no element with id "nope"'],
  );
});

test('navigation identities are never coerced: missing or non-string fields are refused', () => {
  // Real catalog ids that a coercion would forge: "undefined", "123", and a collection named "undefined".
  const tricky = buildDocumentCatalog({
    site: SITE,
    collections: [
      { collection: 'guides', documents: [doc('guides', 'undefined'), doc('guides', '123')] },
      { collection: 'undefined', documents: [doc('undefined', 'page')] },
    ],
    resolvePath: (d) => `/${d.collection}/${d.id}/`,
    resources: [{ kind: 'local', id: 'undefined', path: '/f.zip', mediaType: 'application/zip', title: 'File' }],
  });
  refused(
    () =>
      buildNavigation(tricky, [
        { kind: 'document', collection: 'guides' },
        { kind: 'document', collection: 'guides', id: 123 },
        { kind: 'document', collection: 'guides', id: null },
        { kind: 'document', collection: 'guides', id: { toString: () => '123' } },
        { kind: 'document', id: 'page' },
        { kind: 'resource' },
        { kind: 'resource', id: 0 },
      ]),
    /navigation refused \(7\)/,
    /\[0\]: a document node needs a string collection and a string id/,
    /\[4\]: a document node needs a string collection and a string id/,
    /\[5\]: a resource node needs a string id/,
    /\[6\]: a resource node needs a string id/,
  );
  const ok = buildNavigation(tricky, [
    { kind: 'document', collection: 'guides', id: 'undefined' },
    { kind: 'document', collection: 'guides', id: '123' },
    { kind: 'document', collection: 'undefined', id: 'page' },
    { kind: 'resource', id: 'undefined' },
  ]);
  assert.deepEqual(ok.items.map((i) => i.href), ['/guides/undefined/', '/guides/123/', '/undefined/page/', '/f.zip']);
  // The verify side refuses the same coercion.
  assert.deepEqual(
    referenceTargetsResolve(
      tricky,
      [
        { source: 's', target: { kind: 'document', collection: 'guides', id: 123 } },
        { source: 's', target: { kind: 'resource' } },
      ],
      { inventory: ['guides/123/index.html', 'f.zip'] },
    ).map((f) => f.detail),
    [
      'document reference {"kind":"document","collection":"guides","id":123} needs a string collection and id',
      'resource reference undefined needs a string id',
    ],
  );
});

test('identity is the exact (collection, id) pair: a split that slash-joins the same is not that document', () => {
  const nested = buildDocumentCatalog({
    site: SITE,
    collections: [{ collection: 'guides', documents: [doc('guides', 'chapter/install')] }],
    resolvePath: () => '/install/',
  });
  refused(
    () => buildNavigation(nested, [{ kind: 'document', collection: 'guides/chapter', id: 'install' }]),
    /references unknown document "guides\/chapter\/install"/,
  );
  const ok = buildNavigation(nested, [{ kind: 'document', collection: 'guides', id: 'chapter/install' }]);
  assert.equal(ok.sequence[0].entry.document.id, 'chapter/install');
  assert.deepEqual(breadcrumbs(ok, { collection: 'guides', id: 'chapter/install' }).at(-1).href, '/install/');
  assert.throws(() => breadcrumbs(ok, { collection: 'guides/chapter', id: 'install' }), /unknown document/);
  const findings = referenceTargetsResolve(
    nested,
    [
      { source: 's', target: { kind: 'document', collection: 'guides/chapter', id: 'install' } },
      { source: 's', target: { kind: 'document', collection: 'guides', id: 'chapter/install' } },
    ],
    { inventory: ['install/index.html'] },
  );
  assert.deepEqual(findings.map((f) => f.detail), ['document reference "guides/chapter/install" names no catalog document']);
});

test('one rule for every href: canonical WHATWG serialization, then the parsed origin decides', () => {
  // The rule, reproducibly: an href is an absolute http(s) URL or a site-root-relative path, written
  // exactly as `new URL(href)` / `new URL(href, site)` serializes it (an absolute URL may omit its root
  // "/"). Anything the parser would rewrite is refused, naming what the parser reads.
  const nonCanonical = (href, reads) => [href, `is not in canonical URL form — the URL parser reads it as ${JSON.stringify(reads)}`];
  const table = [
    // [href, expected finding suffix, or null when it resolves cleanly]
    nonCanonical(`${SITE}\\manual\\intro\\`, `${SITE}/manual/intro/`),
    nonCanonical('/guides\\install/', '/guides/install/'),
    nonCanonical('https:/manual/secret/', 'https://manual/secret/'),
    nonCanonical('https:manual/secret/', 'https://manual/secret/'),
    nonCanonical('https:///x', 'https://x/'),
    nonCanonical('http:/x', 'http://x/'),
    nonCanonical('https://DOCS.example.dev/guides/install/', `${SITE}/guides/install/`),
    nonCanonical('https://docs.example.dev:443/guides/install/', `${SITE}/guides/install/`),
    nonCanonical('https://Elsewhere.Example.org/', 'https://elsewhere.example.org/'),
    nonCanonical('https://elsewhere.example.org:443/x', 'https://elsewhere.example.org/x'),
    nonCanonical('/guides/%2e%2e/manual/intro/', '/manual/intro/'),
    nonCanonical(`${SITE}/guides/%2E%2E/manual/intro/`, `${SITE}/manual/intro/`),
    nonCanonical('/guides/../guides/install/', '/guides/install/'),
    nonCanonical('https://bücher.example/', 'https://xn--bcher-kva.example/'),
    [' /guides/install/', 'is neither site-root-relative nor an absolute https: URL'],
    nonCanonical('/guides/install/ ', '/guides/install/'),
    nonCanonical(` ${SITE}/guides/install/`, `${SITE}/guides/install/`),
    nonCanonical(`${SITE}/guides/inst\tall/`, `${SITE}/guides/install/`),
    ['https://user@docs.example.dev/guides/install/', 'carries credentials'],
    ['https://user:pw@elsewhere.example.org/', 'carries credentials'],
    ['/guides%2Finstall/', 'percent-encodes a separator, query, fragment, whitespace, or control character'],
    ['/guides/install/?', 'carries a query; a static page is selected by its path'],
    [`${SITE}?x`, 'carries a query; a static page is selected by its path'],
    ['mailto:someone@example.org', 'is not https: (mailto:)'],
    ['http://elsewhere.example.org/', 'is not https: (http:)'],
    // Clean: punycode host, root URL with or without its "/", canonical same-origin and external URLs.
    ['https://xn--bcher-kva.example/', null],
    [SITE, null],
    [`${SITE}/`, null],
    [`${SITE}/guides/install/#requirements`, null],
    ['/guides/install/#requirements', null],
    ['https://elsewhere.example.org/manual/secret/', null],
  ];
  for (const [href, why] of table) {
    const inventory = [...built, 'index.html'];
    assert.deepEqual(
      check([ref({ kind: 'href', href })], inventory).map((f) => f.detail),
      why === null ? [] : [`link ${JSON.stringify(href)} ${why}`],
      href,
    );
  }
  // An authority-less spelling of a local draft can no longer pass as external.
  const withDraft = buildDocumentCatalog({
    site: SITE,
    collections: [{ collection: 'site', documents: [doc('site', 'home'), doc('site', 'secret', { draft: true })] }],
    resolvePath: (d) => (d.id === 'home' ? '/' : '/manual/secret/'),
  });
  const draftCheck = (href) =>
    referenceTargetsResolve(withDraft, [ref({ kind: 'href', href })], { inventory: ['index.html'] }).map((f) => f.detail);
  assert.equal(draftCheck('https:/manual/secret/').length, 1);
  assert.deepEqual(draftCheck(`${SITE}/manual/secret/`), [
    `link "${SITE}/manual/secret/" points at draft document "site/secret" — a draft is never published, so the link is dead`,
  ]);
});
