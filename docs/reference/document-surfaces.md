# Document discovery and machine surfaces — API reference

Subpaths: `@maquinista-dev/manifold/metadata` and
`@maquinista-dev/manifold/surfaces`. Additive since `0.2.1`, so every post
API on both subpaths keeps its signature and its output bytes. The contract and
its reasons are in
[SPECS.md § Document discovery and machine surfaces](../SPECS.md#document-discovery-and-machine-surfaces).
The catalog these functions read is in [documents.md](documents.md).

Nothing here reads a file, fetches a URL, or copies a resource.

## Exported names

| Name | Subpath | Kind | What it is |
|---|---|---|---|
| `buildDocumentDiscovery(input)` | `/metadata` | function | Discovery record for a document page: canonical, Open Graph, `twitter:card`, and `WebPage` or `TechArticle` JSON-LD. |
| `DocumentSchemaType` | `/metadata` | type | `'WebPage' \| 'TechArticle'` — chosen explicitly; no default. |
| `DocumentStructuredData` | `/metadata` | type | `Pick<PublishedDocument, 'title' \| 'description' \| 'updatedDate'>` — `entry.document` satisfies it. |
| `DocumentStructuredDataRequest` | `/metadata` | type | `{ type; document; organization? }`. |
| `OrganizationIdentity` | `/metadata` | type | `{ name; url?; logo?; sameAs? }` — the only identity a document names. |
| `DocumentSiteIdentity` | `/metadata` | type | `Pick<SiteIdentity, 'title' \| 'lang'>` — no person fields. |
| `renderDocumentLlmsIndex(input)` | `/surfaces` | function | `/llms.txt` for a site with a catalog, optionally composed with posts. |
| `renderDocumentLlmsFull(input)` | `/surfaces` | function | `/llms-full.txt` for a site with a catalog, optionally composed with posts. |
| `renderDocumentSource(entry)` | `/surfaces` | function | One document's raw source at its declared endpoint, via `renderSource`. |
| `DocumentSurfaceInput<D>` | `/surfaces` | type | `{ catalog; site; posts?; collectionTitles? }`. |

## Setup

The examples share one catalog: a manual whose source is published, and an
example with a download.

```ts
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
```

## Metadata

```ts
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
```

`buildDocumentDiscovery` returns the same `DiscoveryData` shape as
`buildDiscovery`:

- `canonical` and `openGraph.url` are `page.url`. Resolve it from the catalog
  path under the prefix (`new URL(joinBase(catalog.base, entry.path),
  catalog.origin)`), or take Astro's `Astro.url`, which already carries it;
  manifold builds no URL.
- `openGraph.type` is `article` for `TechArticle` and `website` for `WebPage`.
- `jsonLd` always has `@context`, `@type`, `description`, `url` and
  `inLanguage`. A `TechArticle` has `headline` and `mainEntityOfPage`; a
  `WebPage` has `name`.
- `dateModified` appears only when the document declares `updatedDate`.
- `author` and `publisher` appear only when `organization` is supplied, and
  both are that `Organization`. A blank `url` or `logo` and an empty `sameAs`
  are omitted.
- Never emitted: `Person`, `BlogPosting`, `ProfilePage`, `datePublished`.

It throws when:

| Problem | Message fragment |
|---|---|
| `type` is missing or not one of the two | `is neither "WebPage" nor "TechArticle"` |
| A blank title or description | `document title cannot be blank` |
| An `updatedDate` that is not a valid `Date` | `updatedDate, when present, must be a valid Date` |
| A blank organization name | `organization.name cannot be blank` |
| An organization `url`, `logo` or `sameAs` entry that is not an absolute `http(s)` URL | `organization.url "/relative" is not an absolute URL` |

`buildDiscovery` and `StructuredDataRequest` are unchanged. A post page keeps
calling them.

## Surfaces

```ts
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
```

The index lists, for each collection in catalog order with at least one
published document, a `## <title>` heading and one line per published document
in consumer order:

```text
## Manual

- [Getting started](https://tool.example.dev/manual/start/): Chapter one.
  - Source: https://tool.example.dev/manual/start.md

## Examples

- [Starter project](https://tool.example.dev/examples/starter/): A complete example.
  - Resource: [zip](https://tool.example.dev/downloads/starter.zip) — application/zip
```

Every URL on these surfaces is the site origin, then the site prefix, then the
prefix-free path: with `base: '/kestrel'` on both the catalog and `site`, the
first line links `https://tool.example.dev/kestrel/manual/start/`. Without a
`base` the URLs are exactly those above.

- `Source:` appears only for a document with a granted raw-source capability,
  at exactly its declared endpoint. The post rule ("`.md` or `.mdx` in place of
  the trailing slash") is never stated for documents.
- `Resource:` lists each referenced resource as a link with its media type,
  titled by `title` or else `id`. Local resources resolve on the site origin
  under the site prefix; external ones are printed as admitted.
- A collection heading is `collectionTitles[name]`, or the collection name.
- Link destinations backslash-escape `(`, `)`, `\` and an `&` that begins a
  character reference (`&copy;`, `&#169;`). A CommonMark parser then reads each
  link as exactly the admitted URL: `/manual/intro)/` is written
  `(https://tool.example.dev/manual/intro\)/)`. `Source:` and `URL:` lines
  carry the bare URL, not a link, and are not escaped.

The full text has one section per published document, in the same order:

```text
---

# Getting started

Collection: Manual
URL: https://tool.example.dev/manual/start/
Source: https://tool.example.dev/manual/start.md

Read me first.
```

- `Updated: YYYY-MM-DD` follows `Collection:` only when the document declares
  `updatedDate`. There is no `Published:` line.
- `Resource:` lines are links. No resource content, local or external, is ever
  included.
- An `.mdx` body is flattened through the registry by `plainMarkdown`. An
  unregistered component, an empty text fallback, or a fallback whose text did
  not survive throws, naming `collection/id.mdx`.

Both files state the site licence (`contentLicense.name`, `url`, then each
`summary` line), as the post surfaces do.

Both renderers throw when:

| Problem | Message fragment |
|---|---|
| `site` is not on the catalog's origin | `is not the catalog's origin` |
| `site.base` is not the catalog's `base`, compared canonically (an absent `base` is `/`) | `site base "/other" is not the catalog's base "/kestrel"` |
| `collectionTitles` names a collection the catalog does not have | `which is not a catalog collection` |
| A blank collection title | `collectionTitles["manual"] cannot be blank` |
| Two published entries (document page, document source, post page, post source) share a collision key | `would be listed at one URL` |
| An MDX component the registry cannot account for (full text only) | `is not registered in the component registry` |

`renderDocumentSource(entry)` returns `renderSource(documentSource(entry).body)`.
It throws for a draft (`is a draft, so its source is not published`) and for a
document with no granted source (`has no raw-source capability`).

## Sites with posts and documents

```ts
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
```

- Documents come first, grouped by collection in catalog order. Then a
  `## Posts` section (index) or the post sections (full text), in the order
  given.
- Each post line and post section is byte-for-byte what `renderLlmsIndex` and
  `renderLlmsFull` emit for it. The index adds the post raw-source sentence,
  scoped to posts, only when there is at least one post.
- Drafts are dropped from `posts` as well as from the catalog.
- A URL that would be listed twice is refused, never deduplicated.

A site with posts and no catalog keeps calling `renderLlmsIndex` and
`renderLlmsFull`; their output does not change.

## What a consumer opts into

| Surface | Function | Notes |
|---|---|---|
| Document page `<head>` | `buildDocumentDiscovery` | Per page. |
| `/llms.txt`, `/llms-full.txt` | `renderDocumentLlmsIndex`, `renderDocumentLlmsFull` | One pair per site. |
| Raw document source | `renderDocumentSource` | Only for documents with `resolveSource`. |
| `/robots.txt` | `renderRobots` | Unchanged. |
| Sitemap | `@astrojs/sitemap` | Astro's integration, configured by the consumer. Not a manifold API. |
| RSS | `renderFeed` | Dated posts only. A project site with no posts does not need it. |

None of these requires a post collection, an RSS feed, or a profile page.
