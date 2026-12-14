import { test } from 'node:test';
import assert from 'node:assert/strict';

// The document/catalog contract (#12), exercised through the published
// `/content` entrypoint with synthetic entries and no Astro runtime: undated
// admission, extension fields, (collection, id) identity, path validation and
// collisions, consumer order, draft visibility, and the raw-source capability.
import { z } from 'astro/zod';
import {
  DOCUMENT_RESERVED_FIELDS,
  documentSchema,
  normalizeDocument,
  normalizePublicationPath,
  buildDocumentCatalog,
  publishedDocuments,
  draftDocuments,
  findDocument,
  documentSource,
} from '@maquinista-dev/manifold/content';

const SITE = 'https://docs.example.dev';

/** A synthetic document entry — the shape a collection loader hands over. */
const entry = (id, over = {}) => ({
  id,
  ...(over.noFile ? {} : { filePath: `src/content/${id}${over.mdx ? '.mdx' : '.md'}` }),
  body: over.body ?? `# ${id}\n`,
  data: {
    title: over.title ?? id,
    description: over.description ?? `about ${id}`,
    draft: over.draft ?? false,
    ...(over.updatedDate ? { updatedDate: over.updatedDate } : {}),
    ...(over.data ?? {}),
  },
});

const doc = (collection, id, over) => normalizeDocument(collection, entry(id, over));

/** The default resolver: `/<collection>/<id>/`. */
const byCollection = (d) => `/${d.collection}/${d.id}/`;

const catalog = (collections, extra = {}) =>
  buildDocumentCatalog({
    site: SITE,
    collections: Object.entries(collections).map(([collection, documents]) => ({ collection, documents })),
    resolvePath: byCollection,
    ...extra,
  });

/** Assert a catalog build is refused with a message matching every pattern. */
const refused = (build, ...patterns) => {
  assert.throws(build, (error) => {
    for (const pattern of patterns) assert.match(error.message, pattern);
    return true;
  });
};

// --- Undated admission -------------------------------------------------------

test('documentSchema admits an undated document and never invents a pubDate', () => {
  const parsed = documentSchema().parse({ title: 'Install', description: 'How to install' });
  assert.deepEqual(parsed, { title: 'Install', description: 'How to install', draft: false });
  assert.equal('pubDate' in parsed, false);
  const dated = documentSchema().parse({ title: 'T', description: 'D', updatedDate: '2026-10-01' });
  assert.ok(dated.updatedDate instanceof Date);
});

test('documentSchema refuses blank title and description', () => {
  assert.throws(() => documentSchema().parse({ title: '  ', description: 'd' }), /title cannot be blank/);
  assert.throws(() => documentSchema().parse({ title: 't', description: '' }), /description cannot be blank/);
});

test('normalizeDocument flattens an undated entry and derives its identity and format', () => {
  const d = doc('guides', 'install', { mdx: true });
  assert.equal(d.collection, 'guides');
  assert.equal(d.id, 'install');
  assert.equal(d.sourceFormat, '.mdx');
  assert.equal(d.body, '# install\n');
  assert.equal(d.draft, false);
  assert.equal('pubDate' in d, false);
  assert.equal('updatedDate' in d, false);
});

test('normalizeDocument needs a stated format when there is no file, and refuses a disagreeing one', () => {
  assert.throws(() => doc('guides', 'gen', { noFile: true }), /no filePath and no stated sourceFormat/);
  const stated = normalizeDocument('guides', entry('gen', { noFile: true }), { sourceFormat: '.md' });
  assert.equal(stated.sourceFormat, '.md');
  assert.equal('filePath' in stated, false);
  assert.throws(
    () => normalizeDocument('guides', entry('x', { mdx: true }), { sourceFormat: '.md' }),
    /disagrees with its file/,
  );
  assert.throws(
    () => normalizeDocument('guides', { ...entry('x'), filePath: 'x.txt' }),
    /only \.md and \.mdx/,
  );
});

test('normalizeDocument re-checks the frontmatter invariants for entries built in code', () => {
  assert.throws(() => doc('guides', 'a', { title: ' ' }), /guides\/a: title cannot be blank/);
  assert.throws(() => doc('guides', 'a', { description: '' }), /description cannot be blank/);
  assert.throws(() => normalizeDocument('guides', { ...entry('a'), data: { title: 't', description: 'd' } }), /draft/);
  assert.throws(() => doc('guides', 'a', { data: { updatedDate: 'yesterday' } }), /updatedDate/);
  assert.throws(() => doc('guides', ' a'), /id must be/);
  assert.throws(() => doc('my/guides', 'a'), /not a single token/);
});

// --- Extension fields --------------------------------------------------------

test('consumer extension fields travel through normalization', () => {
  const schema = documentSchema().extend({ level: z.enum(['intro', 'advanced']) });
  const data = schema.parse({ title: 'T', description: 'D', level: 'intro' });
  const d = normalizeDocument('manual', { id: 'ch1', filePath: 'ch1.md', body: '', data });
  assert.equal(d.level, 'intro');
});

test('an extension field named after a reserved field is refused by name', () => {
  assert.deepEqual([...DOCUMENT_RESERVED_FIELDS], ['collection', 'id', 'filePath', 'sourceFormat', 'body']);
  for (const field of DOCUMENT_RESERVED_FIELDS) {
    assert.throws(() => doc('guides', 'a', { data: { [field]: 'x' } }), new RegExp(`declares "${field}"`));
  }
});

// --- Identity across collections ---------------------------------------------

test('the same id in two collections is two documents', () => {
  const c = catalog({ guides: [doc('guides', 'install')], manual: [doc('manual', 'install')] });
  assert.equal(findDocument(c, { collection: 'guides', id: 'install' }).path, '/guides/install/');
  assert.equal(findDocument(c, { collection: 'manual', id: 'install' }).path, '/manual/install/');
  assert.equal(findDocument(c, { collection: 'examples', id: 'install' }), undefined);
});

test('a duplicate (collection, id), a twice-listed collection, or a misfiled document is refused', () => {
  refused(() => catalog({ guides: [doc('guides', 'a'), doc('guides', 'a')] }), /guides\/a: duplicate document identity/);
  refused(
    () =>
      buildDocumentCatalog({
        site: SITE,
        collections: [
          { collection: 'guides', documents: [doc('guides', 'a')] },
          { collection: 'guides', documents: [doc('guides', 'b')] },
        ],
        resolvePath: byCollection,
      }),
    /collection "guides" is listed twice/,
  );
  refused(() => catalog({ guides: [doc('manual', 'a')] }), /belongs to collection "manual", not "guides"/);
});

// --- Paths: validation and collisions ----------------------------------------

test('a path collision across collections is refused, naming both sides', () => {
  refused(
    () =>
      catalog({ guides: [doc('guides', 'start')], manual: [doc('manual', 'start')] }, { resolvePath: (d) => `/${d.id}/` }),
    /manual\/start: path "\/start\/" collides with guides\/start/,
  );
});

test('trailing slash, percent-escapes and case are normalized before comparison', () => {
  const cases = [
    ['/a', '/a/'],
    ['/caf%C3%A9/', '/café/'],
    ['/caf%c3%a9/', '/caf%C3%A9/'],
    ['/Guide/', '/guide/'],
    ['/%41/', '/a/'],
  ];
  for (const [first, second] of cases) {
    const paths = { 'guides/x': first, 'manual/x': second };
    refused(
      () =>
        catalog({ guides: [doc('guides', 'x')], manual: [doc('manual', 'x')] }, { resolvePath: (d) => paths[`${d.collection}/${d.id}`] }),
      /collides with/,
    );
  }
});

test('normalizePublicationPath keeps the trailing-slash choice and spells escapes one way', () => {
  assert.deepEqual(normalizePublicationPath('/caf%c3%a9/', SITE), { path: '/caf%C3%A9/', key: '/café' });
  assert.deepEqual(normalizePublicationPath('/café', SITE), { path: '/caf%C3%A9', key: '/café' });
  assert.deepEqual(normalizePublicationPath('/', SITE), { path: '/', key: '/' });
  assert.deepEqual(normalizePublicationPath('/Manual/Ch-1/', SITE), { path: '/Manual/Ch-1/', key: '/manual/ch-1' });
});

test('unsafe and off-origin paths are refused', () => {
  const unsafe = {
    'guides/abs': 'https://evil.example/x/',
    'guides/rel': 'relative/x/',
    'guides/proto': '//evil.example/x/',
    'guides/query': '/x/?a=1',
    'guides/frag': '/x/#top',
    'guides/dot': '/a/../b/',
    'guides/encdot': '/a/%2e%2E/b/',
    'guides/slash': '/a%2Fb/',
    'guides/backslash': '/a\\b/',
    'guides/space': '/a b/',
    'guides/empty': '/a//b/',
    'guides/badesc': '/a%zz/',
    'guides/surrogate': '/a\uD800/',
    'guides/nbsp': '/a\u00a0b/',
    'guides/c1': '/a\u0085b/',
    'guides/encspace': '/a%20b/',
    'guides/encnbsp': '/a%C2%A0b/',
    'guides/enctab': '/a%09b/',
  };
  const documents = Object.keys(unsafe).map((key) => doc('guides', key.split('/')[1]));
  assert.throws(
    () => catalog({ guides: documents }, { resolvePath: (d) => unsafe[`${d.collection}/${d.id}`] }),
    (error) => {
      // Every one is reported, in one error, not only the first.
      assert.match(error.message, new RegExp(`refused \\(${documents.length}\\)`));
      for (const key of Object.keys(unsafe)) assert.match(error.message, new RegExp(`${key}: `));
      return true;
    },
  );
});

test('whitespace and control characters are refused the same way literal or percent-encoded', () => {
  for (const path of ['/a b/', '/a%20b/', '/a\u00a0b/', '/a%C2%A0b/', '/a\u0085b/', '/a%C2%85b/', '/a\u2028b/']) {
    assert.throws(() => normalizePublicationPath(path, SITE), /whitespace/, path);
  }
  // Non-whitespace Unicode is fine, and spelled one way.
  assert.equal(normalizePublicationPath('/naïve/', SITE).path, '/na%C3%AFve/');
});

test('a page also claims the files a static build writes for it', () => {
  const resource = (path) => [{ kind: 'local', id: 'r', path, mediaType: 'text/html' }];
  // A page at /a/ is written to a/index.html (directory format) or a.html (file format).
  refused(
    () => catalog({ guides: [doc('guides', 'a')] }, { resolvePath: () => '/a/', resources: resource('/a/index.html') }),
    /guides\/a: output file "\/a\/index\.html" of path "\/a\/" collides with resource "r" \("\/a\/index\.html"\)/,
  );
  refused(
    () => catalog({ guides: [doc('guides', 'a')] }, { resolvePath: () => '/a/', resources: resource('/a.html') }),
    /guides\/a: output file "\/a\.html" of path "\/a\/" collides with resource "r"/,
  );
  // The root page is written to /index.html.
  refused(
    () => catalog({ guides: [doc('guides', 'home')] }, { resolvePath: () => '/', resources: resource('/index.html') }),
    /guides\/home: output file "\/index\.html" of path "\/" collides with resource "r"/,
  );
  // The other order names the page's output file.
  refused(
    () =>
      catalog(
        { guides: [doc('guides', 'a')] },
        { resolvePath: () => '/a/', reservedPaths: ['/a/index.html'] },
      ),
    /guides\/a: output file "\/a\/index\.html" of path "\/a\/" collides with reserved path/,
  );
  // A page whose path is another page's output file collides too.
  refused(
    () =>
      catalog(
        { guides: [doc('guides', 'a'), doc('guides', 'b')] },
        { resolvePath: (d) => (d.id === 'a' ? '/x/' : '/x/index.html') },
      ),
    /guides\/b: path "\/x\/index\.html" collides with guides\/a/,
  );
  // Distinct files are still distinct: a nested page, a source and a download beside a page.
  assert.doesNotThrow(() =>
    catalog(
      { guides: [doc('guides', 'a'), doc('guides', 'b')] },
      {
        resolvePath: (d) => (d.id === 'a' ? '/a/' : '/a/b/'),
        resolveSource: (d) => ({ path: `/a/${d.id}.md`, body: '' }),
        resources: resource('/a/download.zip'),
      },
    ),
  );
});

test('a file claim — a source or a local resource — cannot end in a slash', () => {
  refused(
    () => catalog({ guides: [doc('guides', 'a')] }, { resources: [{ kind: 'local', id: 'dir', path: '/files/', mediaType: 'text/html' }] }),
    /resource "dir": path "\/files\/" names a directory/,
  );
});

test('the site must be a bare origin; a path prefix belongs in base', () => {
  assert.throws(() => normalizePublicationPath('/a/', 'https://example.dev/docs/'), /not a bare origin\. .*`base`/);
  assert.throws(() => normalizePublicationPath('/a/', 'example.dev'), /not an absolute URL/);
  assert.throws(() => normalizePublicationPath('/a/', 'ftp://example.dev'), /not an http\(s\) origin/);
});

test('reserved paths (N1): a document that lands on a post URL is refused', () => {
  refused(
    () => catalog({ guides: [doc('guides', 'hello')] }, { resolvePath: () => '/posts/hello/', reservedPaths: ['/posts/hello/', '/posts/hello.md', '/posts/hello/'] }),
    /guides\/hello: path "\/posts\/hello\/" collides with reserved path/,
  );
  // Overlapping reserved paths describe what is already served; they are not a collision.
  assert.doesNotThrow(() => catalog({ guides: [doc('guides', 'a')] }, { reservedPaths: ['/llms.txt', '/llms.txt'] }));
});

// --- Consumer order ------------------------------------------------------------

test('order is the consumer order — never alphabetical, never by date', () => {
  const manual = ['zeta', 'alpha', 'mid'].map((id, i) =>
    doc('manual', id, { updatedDate: new Date(`2026-0${3 - i}-01`) }),
  );
  const c = catalog({ manual, guides: [doc('guides', 'b'), doc('guides', 'a')] });
  assert.deepEqual(
    publishedDocuments(c).map((e) => `${e.document.collection}/${e.document.id}`),
    ['manual/zeta', 'manual/alpha', 'manual/mid', 'guides/b', 'guides/a'],
  );
  assert.deepEqual(publishedDocuments(c, 'guides').map((e) => e.document.id), ['b', 'a']);
  assert.deepEqual(publishedDocuments(c, 'unknown'), []);
  // Building twice from the same input is the same order.
  assert.deepEqual(publishedDocuments(catalog({ manual })).map((e) => e.document.id), ['zeta', 'alpha', 'mid']);
});

// --- Drafts ----------------------------------------------------------------------

test('drafts are visible to validators and excluded from the published view', () => {
  const c = catalog({ guides: [doc('guides', 'live'), doc('guides', 'wip', { draft: true })] });
  assert.deepEqual(publishedDocuments(c).map((e) => e.document.id), ['live']);
  assert.deepEqual(draftDocuments(c).map((e) => e.path), ['/guides/wip/']);
  assert.equal(findDocument(c, { collection: 'guides', id: 'wip' }).document.draft, true);
});

test('a draft still claims its path, so the collision is caught before it publishes', () => {
  refused(
    () =>
      catalog({ guides: [doc('guides', 'a'), doc('guides', 'b', { draft: true })] }, { resolvePath: () => '/same/' }),
    /guides\/b: path "\/same\/" collides with guides\/a/,
  );
});

// --- The raw-source capability ---------------------------------------------------

test('a granted source is carried with its bytes; an ungranted one cannot be claimed', () => {
  const c = catalog(
    { guides: [doc('guides', 'with'), doc('guides', 'without')] },
    { resolveSource: (d) => (d.id === 'with' ? { path: `/guides/${d.id}.md`, body: '---\ntitle: with\n---\n# with\n' } : undefined) },
  );
  const withSource = findDocument(c, { collection: 'guides', id: 'with' });
  assert.deepEqual(documentSource(withSource), { path: '/guides/with.md', body: '---\ntitle: with\n---\n# with\n' });
  const without = findDocument(c, { collection: 'guides', id: 'without' });
  assert.equal(without.path, '/guides/without/');
  assert.equal(without.source, undefined);
  assert.throws(() => documentSource(without), /guides\/without: has no raw-source capability/);
});

test('source capability errors: unreadable bytes, untruthful extension, colliding path', () => {
  refused(
    () => catalog({ guides: [doc('guides', 'a')] }, { resolveSource: () => ({ path: '/guides/a.md', body: undefined }) }),
    /guides\/a: source bytes are not readable text/,
  );
  refused(
    () => catalog({ guides: [doc('guides', 'a', { mdx: true })] }, { resolveSource: () => ({ path: '/guides/a.md', body: '' }) }),
    /does not end in its sourceFormat "\.mdx"/,
  );
  refused(
    () =>
      catalog(
        { guides: [doc('guides', 'a')], manual: [doc('manual', 'a')] },
        { resolveSource: (d) => ({ path: '/source/a.md', body: '' }) },
      ),
    /manual\/a source: path "\/source\/a\.md" collides with guides\/a source/,
  );
});

test('a source is never guessed from /posts/', () => {
  const c = catalog({ guides: [doc('guides', 'a')] });
  assert.equal(findDocument(c, { collection: 'guides', id: 'a' }).source, undefined);
});

// --- Static resources ------------------------------------------------------------

test('resources: local paths share the path space; external links are https-only and off-site', () => {
  const resources = [
    { kind: 'local', id: 'starter', path: '/downloads/starter.zip', mediaType: 'application/zip', title: 'Starter kit' },
    { kind: 'external', id: 'spec', url: 'https://spec.example.org/v1', mediaType: 'text/html' },
  ];
  const c = catalog(
    { examples: [doc('examples', 'hello')] },
    { resources, resolveResources: (d) => (d.id === 'hello' ? ['starter', 'spec'] : []) },
  );
  const hello = findDocument(c, { collection: 'examples', id: 'hello' });
  assert.deepEqual(hello.resources.map((r) => r.id), ['starter', 'spec']);
  assert.deepEqual(c.resources.map((r) => r.kind), ['local', 'external']);

  refused(
    () =>
      catalog(
        { examples: [doc('examples', 'hello')] },
        {
          resources: [
            { kind: 'local', id: 'clash', path: '/examples/hello/index.html', mediaType: 'text/html' },
            { kind: 'external', id: 'http', url: 'http://spec.example.org/', mediaType: 'text/html' },
            { kind: 'external', id: 'self', url: `${SITE}/x`, mediaType: 'text/html' },
            { kind: 'external', id: 'creds', url: 'https://u:p@spec.example.org/', mediaType: 'text/html' },
            { kind: 'local', id: 'type', path: '/t.bin', mediaType: 'binary' },
            { kind: 'local', id: 'type', path: '/t2.bin', mediaType: 'application/octet-stream' },
          ],
          resolveResources: () => ['missing'],
        },
      ),
    /examples\/hello: output file "\/examples\/hello\/index\.html" of path "\/examples\/hello\/" collides with resource "clash"/,
    /resource "http": external URL must be https:/,
    /resource "self": external URL points at this site/,
    /resource "creds": external URL carries credentials/,
    /resource "type": media type "binary"/,
    /resource "type": duplicate resource id/,
    /examples\/hello: references unknown resource "missing"/,
  );
});

test('the catalog is frozen at every level it owns, and documents are snapshots', () => {
  const a = doc('guides', 'a');
  const c = catalog(
    { guides: [a, doc('guides', 'b')] },
    {
      resolveSource: () => undefined,
      resources: [{ kind: 'local', id: 'r', path: '/r.zip', mediaType: 'application/zip' }],
      resolveResources: () => ['r'],
    },
  );
  assert.equal(c.origin, SITE);
  // Replacing a collection's documents, or editing an admitted path, throws in strict mode.
  assert.throws(() => {
    c.collections[0].documents = [...c.collections[0].documents].reverse();
  }, TypeError);
  assert.throws(() => {
    c.collections[0].documents[0].path = '/b/';
  }, TypeError);
  assert.throws(() => {
    c.collections[0].documents[0].document.title = 'changed';
  }, TypeError);
  assert.throws(() => {
    c.resources[0].path = '/other.zip';
  }, TypeError);
  assert.ok(Object.isFrozen(c.collections[0].documents[0].resources[0]));
  // The caller's object is not frozen, and changing it does not reach the catalog.
  a.title = 'renamed by caller';
  assert.equal(findDocument(c, { collection: 'guides', id: 'a' }).document.title, 'a');
  assert.deepEqual(publishedDocuments(c).map((e) => e.document.id), ['a', 'b']);
});

test('a granted source is frozen with its entry', () => {
  const c = catalog({ guides: [doc('guides', 'a')] }, { resolveSource: () => ({ path: '/a.md', body: 'x' }) });
  assert.ok(Object.isFrozen(findDocument(c, { collection: 'guides', id: 'a' }).source));
});
