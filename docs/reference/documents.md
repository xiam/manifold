# Documents and the publication catalog — API reference

Subpath: `@maquinista-dev/manifold/content`. Additive since `0.2.1`, so every post
API on the same subpath is unchanged. The contract and its reasons are in
[SPECS.md § Documents and the publication catalog](../SPECS.md#documents-and-the-publication-catalog).

A **document** is an undated page — a guide, a manual chapter, an example. The
consumer loads it, decides its URL, and decides its order. A **catalog** admits
a set of document collections and static resources together, so that identity,
path and source claims are checked across all of them at once.

Nothing here reads a file, fetches a URL, or copies a resource.

## Exported names

Downstream work imports these names; it does not redefine them.

| Name | Kind | What it is |
|---|---|---|
| `DocumentFrontmatter` | type | `{ title; description; updatedDate?; draft }` — no `pubDate`. |
| `DocumentEntry` | type | `{ id; filePath?; body?; data: DocumentFrontmatter }` — what a loader hands over. |
| `PublishedDocument` | type | The flat document: `collection`, `id`, `filePath?`, `sourceFormat`, `body`, `title`, `description`, `updatedDate?`, `draft`. |
| `DocumentIdentity` | type | `{ collection; id }` — the identity. `id` alone is not one. |
| `DOCUMENT_RESERVED_FIELDS` | const | `['collection', 'id', 'filePath', 'sourceFormat', 'body']` — names an extension field may not use. |
| `documentSchema()` | function | The frontmatter schema (`astro/zod`). Extend it with `.extend({ … })`. |
| `normalizeDocument(collection, entry, options?)` | function | Entry → `PublishedDocument`, extension fields carried and typed. |
| `PublicationPath` | type | `{ path; key }` — canonical spelling and collision key. |
| `normalizePublicationPath(path, site)` | function | Validate one site-root-relative path; return its `PublicationPath`. |
| `normalizeBase(base?)` | function | Canonicalise a site prefix: `/` for the root, else no trailing slash (`/my-site/` → `/my-site`). |
| `joinBase(base, path)` | function | Prepend a site prefix to a site-root-relative path: `joinBase('/my-site', '/posts/x/')` → `/my-site/posts/x/`. |
| `StaticResource` | type | `{ kind: 'local'; id; path; mediaType; title? }` or `{ kind: 'external'; id; url; mediaType; title? }`. |
| `DocumentCollection<D>` | type | `{ collection; documents }` — one collection, in consumer order. |
| `DocumentSource` | type | `{ path; body }` — a raw-source capability. |
| `DocumentCatalogInput<D>` | type | The argument of `buildDocumentCatalog`. |
| `buildDocumentCatalog(input)` | function | Admit everything, or throw one error that lists every problem. |
| `DocumentCatalog<D>`, `CatalogCollection<D>`, `CatalogDocument<D>` | types | The admitted, frozen catalog. `DocumentCatalog` carries `origin` and the canonical `base`. |
| `publishedDocuments(catalog, collection?)` | function | Non-draft documents in consumer order. |
| `draftDocuments(catalog)` | function | Drafts, with their exact paths, for validators. |
| `findDocument(catalog, identity)` | function | Look up by `(collection, id)`, drafts included. |
| `documentSource(entry)` | function | The raw-source capability, or an error that names the document. |

## Entries and normalization

```ts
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
```

`normalizeDocument` throws, naming `collection/id`, when:

- the collection name is not one token (`[A-Za-z0-9][A-Za-z0-9._-]*`);
- the id is blank or has surrounding whitespace;
- the frontmatter declares a field in `DOCUMENT_RESERVED_FIELDS`;
- the title or description is blank, `draft` is not a boolean, or `updatedDate`
  is not a valid `Date`;
- the file is neither `.md` nor `.mdx`;
- there is no `filePath` and no `options.sourceFormat`, or the two disagree.

A document does **not** need a `filePath`. A document from a non-file loader
states its format with `options.sourceFormat` and still renders as HTML.

## The catalog

```ts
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
```

`buildDocumentCatalog` collects every problem and throws one `Error` that lists
them all. It refuses:

| Problem | Example message fragment |
|---|---|
| `site` is not a bare `http(s)` origin | `is not a bare origin. A site served under a path prefix states the prefix in \`base\`` |
| A `base` that `normalizeBase` refuses | `base "/my site/": path "/my site" contains whitespace`; `base "/café" holds a percent-escape (canonical form "/caf%C3%A9")` |
| A collection listed twice; a document filed under another collection | `collection "guides" is listed twice` |
| A duplicate `(collection, id)` | `guides/a: duplicate document identity` |
| A path that fails `normalizePublicationPath` | `guides/a: path "/a/?x=1" carries a query or fragment` |
| Two paths with one collision key — pages, sources, local resources and reserved paths, across collections, drafts included | `manual/start: path "/start/" collides with guides/start ("/start/")` |
| A page's output file (`<key>/index.html`, `<key>.html`, root `/index.html`) claimed by anything else | `guides/a: output file "/a/index.html" of path "/a/" collides with resource "r"` |
| A source or local resource path ending in `/` | `resource "dir": path "/files/" names a directory` |
| Source bytes that are not a string | `source bytes are not readable text` |
| A source path whose extension is not the document's `sourceFormat` | `does not end in its sourceFormat ".mdx"` |
| A resource with a duplicate id, a bad media type, or a blank title | `resource "zip": media type "binary" is not type/subtype` |
| An external resource that is not `https:`, has credentials, or points at the site | `external URL points at this site; declare it as a local resource` |
| A reference to a resource id that is not admitted | `references unknown resource "missing"` |

### Path rules

A page path, a source path, a local resource path and a reserved path all follow
the same rules.

- It starts with exactly one `/`. Absolute URLs, relative paths and `//host`
  paths are refused.
- It has no `?` or `#`.
- It has no Unicode whitespace (`\s`), no control character (`\p{Cc}`) and no
  backslash, literal or percent-encoded. So `/a b/`, `/a%20b/` and
  `/a%C2%A0b/` are all refused.
- It has no empty segment and no `.` or `..` segment, literal or
  percent-encoded. It does not percent-encode `/`, `?` or `#`.
- A source path or a local resource path names a file, so it does not end
  in `/`.
- **Canonical spelling** (`path`): each segment is percent-decoded and
  re-encoded with `encodeURIComponent`. The trailing slash is kept as written.
  So `/caf%c3%a9/` and `/café/` are both `/caf%C3%A9/`. Link to this spelling.
- **Collision key** (`key`): the decoded path, NFC-normalized, lower-cased,
  without its trailing slash. So `/a`, `/a/`, `/A/` and `/%41/` collide.
- **Output files.** A page path and a reserved path also claim the files a
  static build writes for them: `<key>/index.html` and `<key>.html`, or
  `/index.html` for the root. So a page at `/a/` collides with a local resource
  at `/a/index.html` or `/a.html`, under any of Astro's `directory`, `file` and
  `preserve` build formats. The message names the output file:
  `guides/a: output file "/a/index.html" of path "/a/" collides with resource "r"`.

### The site prefix

`site` is a bare origin; a `site` with a path (`https://example.dev/docs/`) is
refused. A site served under a path prefix passes it as `base`, the same value
as Astro's `base`. Every path stays **prefix-free**: `resolvePath`, sources,
resources and reserved paths are written and validated exactly as at the domain
root. Apply the prefix where you produce an href or an absolute URL:

```ts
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
```

`normalizeBase` refuses what the path rules refuse (a missing leading `/`, `//`,
`?` or `#`, whitespace, control characters, backslashes, empty or dot segments,
encoded separators), naming the input. It also refuses a prefix whose canonical
form holds a percent-escape — a literal `%` (`/a%25b`), a non-ASCII segment
(`/café`, `/caf%C3%A9`) or an escaped reserved character (`/a$b`, `/a&b`) —
because Astro 7.4.1 cannot serve one. Spell a prefix in unescaped ASCII:
letters, digits, `-`, `.`, `_` and `~` (and `!`, `*`, `'`, `(`, `)`, which stay
literal). Publication paths may still hold escapes. `joinBase` requires a path
that starts with exactly one `/` and holds no whitespace, control character or
backslash; it may carry a `#fragment`. The host serves `dist/` at the prefix and redirects the
bare prefix to `/docs/`. See
[SPECS.md § The site prefix](../SPECS.md#the-site-prefix).

## Views

```ts
const published = publishedDocuments(catalog); // guides/install, manual/install — the draft is excluded
const guide = findDocument(catalog, { collection: 'guides', id: 'install' });
const sourceBody: string | undefined = guide ? documentSource(guide).body : undefined;
// documentSource(findDocument(catalog, { collection: 'manual', id: 'install' })!) throws:
// the manual chapter has no raw-source capability.
```

- `publishedDocuments` excludes `draft: true`. Each surface built on the
  catalog applies it for itself.
- `draftDocuments` and `findDocument` include drafts, because a validator
  needs a draft's exact paths to prove nothing was emitted for it.
- Order is the input order everywhere: collections as listed, documents as
  listed, resources as listed. Nothing is sorted.
- The catalog is frozen at every level it owns, and each `document` is a
  shallow snapshot. Changing the caller's object afterwards does not change the
  catalog. Values nested in an extension field are not frozen.
- `documentSource` throws for a document with no granted source:
  `manual/install: has no raw-source capability`.

## Reserved paths and posts (N1)

A post collection is not part of the catalog, but it serves `/posts/<id>/` and
`sourceHref(post)`. Pass those, and any machine surface path, as
`reservedPaths`. A catalog path that collides with one is refused at admission,
with the same key as any other collision. Overlapping reserved paths are not a
collision with each other.

```js
reservedPaths: posts.flatMap((post) => [`/posts/${post.id}/`, sourceHref(post)]),
```
