# Document navigation and reference integrity — API reference

Subpaths: `@maquinista-dev/manifold/content` (navigation and the table of
contents) and `@maquinista-dev/manifold/verify` (build-output and reference
checks). Additive since `0.2.1`,
so every existing export on both subpaths is unchanged. The contract and its
reasons are in
[SPECS.md § Document navigation and reference integrity](../SPECS.md#document-navigation-and-reference-integrity).
It builds on the [document catalog](documents.md).

The consumer writes an explicit, ordered navigation tree. Manifold checks it
against the catalog and returns **data**: the tree for a sidebar, a breadcrumb
chain and previous/next documents for each page, and table-of-contents entries
from the headings Astro rendered. The consumer's layouts render that data. No
function here returns HTML, reads a file, or fetches a URL.

**This is not a link checker.** The checks cover structured references — the
navigation tree, and references a consumer keeps in data — against a build
inventory the caller supplies. Links written in prose, the internals of
components, and whether an external site is still up are not checked. See
[Coverage](#coverage).

## Exported names

From `@maquinista-dev/manifold/content`:

| Name | Kind | What it is |
|---|---|---|
| `NavigationNode` | type | The consumer's tree node: `{ kind: 'group'; label; children }`, `{ kind: 'document'; collection; id; label? }` or `{ kind: 'resource'; id; label? }`. |
| `buildNavigation(catalog, tree)` | function | Resolve a tree against a catalog, or throw one error that lists every problem. |
| `Navigation<D>` | type | `{ catalog; items; sequence }` — the resolved, frozen tree and its document reading order. |
| `NavigationItem<D>`, `NavigationGroup<D>`, `NavigationDocument<D>`, `NavigationResource` | types | Resolved nodes. Leaves carry `label` and `href`; a document leaf carries its catalog `entry`, a resource leaf its `resource`. |
| `breadcrumbs(navigation, identity)` | function | The chain of group labels, then the document. |
| `Breadcrumb` | type | `{ kind: 'group'; label }` or `{ kind: 'document'; label; href }`. |
| `adjacentDocuments(navigation, identity)` | function | `{ previous?, next? }` in depth-first reading order. |
| `AdjacentDocuments<D>` | type | Its result. |
| `RenderedHeading` | type | Astro's `MarkdownHeading`: `{ depth; slug; text }`. |
| `tableOfContents(headings, options?)` | function | Nested TOC entries from rendered headings, within a depth range. |
| `TocEntry`, `TocOptions` | types | `{ id; text; depth; children }`; `{ minDepth?; maxDepth? }`. |

From `@maquinista-dev/manifold/verify`:

| Name | Kind | What it is |
|---|---|---|
| `OutputInventory` | type | `Iterable<string>` — emitted file paths relative to the build root. |
| `catalogOutputsEmitted(catalog, inventory)` | function | Every published page, granted source of a published document, and local resource is in the inventory. |
| `draftOutputsAbsent(catalog, inventory)` | function | No draft page or draft source is in the inventory, by exact resolved path. |
| `ReferenceTarget`, `StructuredReference` | types | A target (`document` + optional `fragment`, `resource`, or `href`), the `source` that made the reference, and an optional `from` page (a document identity or a prefix-free `{ path }`) that a document-relative `href` resolves against. |
| `navigationReferences(navigation, source?)` | function | One `StructuredReference` per navigation leaf, named by its place in the tree. |
| `ReferenceCheckOptions` | type | `{ inventory; renderedIds? }`. |
| `referenceTargetsResolve(catalog, references, options)` | function | Every reference resolves to an emitted, published target. |

All three verify functions return `Finding[]`. The caller decides what a finding
means: fail the build, collect findings, or print them.

## The tree

```ts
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
```

A tree has three node kinds, and no free-form link: every target is something
the catalog admitted, so every target can be checked.

- A `group` is a labelled, ordered list. It is not a link.
- A `document` names a catalog document by `(collection, id)`. Its label
  defaults to the document's title.
- A `resource` names an admitted static resource by id, local or external. Its
  label defaults to the resource's title, and is required when the resource has
  none.

`buildNavigation` collects every problem and throws one `Error` that lists them
all. It refuses:

| Problem | Example message fragment |
|---|---|
| A node of another kind, or not an object | `navigation [0]: kind "link" is not "group", "document" or "resource"` |
| A document node without a string `collection` and `id`, or a resource node without a string `id` — never coerced, so a missing id cannot match a document whose id is `"undefined"` | `a document node needs a string collection and a string id` |
| A group without a label, or without a `children` array | `navigation › Guides: children must be an array of navigation nodes` |
| A blank `label` on any node | `label, when present, must be a non-blank string` |
| A cycle: a group inside its own subtree | `navigation › Outer › Inner [0]: group "Outer" contains itself` |
| A document the catalog does not hold | `references unknown document "guides/missing"` |
| A draft document | `references draft document "manual/next" — navigation never links to a draft` |
| The same document placed twice | `places document "guides/install" a second time` |
| A resource id the catalog did not admit | `references unknown resource "missing-download"` |
| A resource with no title and no label | `resource "spec" has no title, so the node needs a label` |

Each message names the node by its group labels and position, for example
`navigation › Manual [1]`.

**Unlisted documents are legal.** A published document that is in no tree still
publishes. It has no previous/next, and its breadcrumb chain is only itself.

**One place per document, per tree.** A document appears at most once in a
tree, so it has exactly one breadcrumb chain. A consumer with several trees (one
per manual, a footer list) calls `buildNavigation` once per tree; each result
answers for its own tree.

## Rendering the data

```ts
// A sidebar renders nav.items however the consumer likes; this is one way.
const sidebar = (items: readonly NavigationItem[]): string =>
  items.map((item) => (item.kind === 'group'
    ? `<li>${item.label}<ul>${sidebar(item.children)}</ul></li>`
    : `<li><a href="${item.href}">${item.label}</a></li>`)).join('');

const here = { collection: 'manual', id: 'intro' };
const trail = breadcrumbs(nav, here); // Manual › Introduction
const { previous, next } = adjacentDocuments(nav, here); // guides/install, manual/config
const previousHref: string | undefined = previous?.href; // '/guides/install/' — the download is skipped
```

- `items` is the tree in declared order. Groups keep their children's order.
- `sequence` is the document leaves in depth-first declared order. It is the
  reading order `adjacentDocuments` follows, across group boundaries. A
  resource is never in it, so a download or an external link between two
  documents is never "next".
- `breadcrumbs` returns each enclosing group's label, outermost first, then the
  document with its `href`. A group crumb has no `href`.
- Both lookups throw for an identity the catalog does not hold.
- The navigation is frozen at every level it owns.

The test suite renders one navigation through two unrelated layouts — a nested
sidebar and a one-line trail with a pager — without any engine change
(`packages/engine/test/navigation.test.mjs`).

## Table of contents

```ts
// In the page route: const { headings } = await render(entry);
const headings: MarkdownHeading[] = [
  { depth: 2, slug: 'requirements', text: 'Requirements' },
  { depth: 3, slug: 'node', text: 'Node' },
  { depth: 2, slug: 'steps', text: 'Steps' },
];
const toc = tableOfContents(headings, { minDepth: 2, maxDepth: 3 });
const firstChild: string | undefined = toc[0]?.children[0]?.id; // 'node' — Astro's id, not a re-slug
```

`tableOfContents` takes the `headings` that Astro's `render(entry)` returns. It
never slugs Markdown itself, so the TOC and the page cannot disagree about an
id.

- Ids and order are preserved exactly; `depth` is the heading's own depth.
- `minDepth` and `maxDepth` (inclusive) choose the range. The defaults are 1
  and 6, so nothing is dropped unless the consumer asks.
- A heading nests under the nearest earlier kept heading with a smaller depth.
  A skipped level (an `h4` straight after an `h2`) nests under the `h2`; it is
  not dropped.
- It throws, listing every problem, on: a depth range that is not two integers
  in 1–6 with `minDepth <= maxDepth`; a heading depth outside 1–6; a blank id;
  text that is not a string; and **a duplicate id anywhere on the page**,
  whatever the range: `heading [5]: id "install" duplicates heading [1]`.

Styling, numbering and collapse behaviour are the consumer's.

## Checking the build output

```ts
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
```

### The inventory

The inventory is the list of files the build emitted, relative to the build
root: `guides/install/index.html`, `downloads/starter.zip`. A leading `/` or
`./` is ignored and `\` reads as `/`. Names are compared after NFC
normalization and are otherwise exact, case included. Catalog paths are
percent-decoded before comparison, because a build writes the decoded name:
the page `/caf%C3%A9/` is the file `café/index.html`.

A **page** is present when either file a build may write it to is present:
`<path>/index.html` or `<path>.html` (`index.html` for the root). That is the
same three-format rule the catalog claims at admission. A **source** and a
**local resource** are exact files.

### `catalogOutputsEmitted`

Reports, under the document identity or `resource "<id>"`:

- a published document whose page is missing;
- a published document whose granted raw source is missing;
- a local resource whose file is missing.

Drafts and external resources are not looked for.

### `draftOutputsAbsent`

Reports each draft page file and draft source file that **is** in the inventory,
under the file's name, with guideline `Draft exclusion`. It compares the
draft's exact resolved paths, never a substring of its id: a published
`/manual/secret-sauce/` is not a leak of a draft at `/manual/secret/`. The older
slug-based `draftFileEmitted` and `draftLeaks` are unchanged.

### `referenceTargetsResolve`

Each finding's `where` is the reference's `source`; its `detail` names the
offending target. Use `navigationReferences(nav)` to check a navigation tree
with the same rules, named `navigation › <group> › <label>` (or your own
`source` prefix).

| Target | Checked |
|---|---|
| `document` | The identity is in the catalog, is not a draft, and its page is emitted. With a `fragment`, and when `renderedIds` returns ids for that document, the fragment is one of them. |
| `resource` | The id is admitted. A local resource's file is emitted. |
| `href`, any | **One rule first:** it must be an absolute `http(s)` URL or a site-root-relative path, written exactly as the WHATWG URL parser serializes it — `new URL(href).href === href` (an absolute URL may omit its root `/`), or `new URL(href, site).href === site + href` for a path. Otherwise: `is not in canonical URL form — the URL parser reads it as "…"`. So a backslash, `https:/x`, `https:x`, `https:///x`, an uppercase host, a default `:443`, a dot segment (literal or `%2e`), a Unicode host (write the punycode) and surrounding whitespace are all refused. The parsed origin alone then decides local or external. Userinfo is refused on any origin. |
| `href`, local (site origin) | No query (not even an empty `?`), and no escape of `/`, `?`, `#`, whitespace, a control character or a backslash — the catalog's own path rule. A path naming a catalog page is checked as that document (a link to a draft is reported), present in either output format, with its fragment decoded and checked as above. A path naming **one output file** of a page (`/a/index.html` or `/a.html`) is also that document, but only that exact file counts: nothing redirects one build format to the other, and `/a/index.html/` is not the file. A path naming a granted source or local resource is checked as that exact file. Any other path is present when the file itself, `<path>.html` or `<path>/index.html` is present (`<path>index.html` or `<path-without-slash>.html` after a trailing slash). |
| `href`, external | **Syntax only**: canonical and `https:`. Never fetched. |
| `href`, document-relative (`x/`, `../x/`, `./f.pdf`, `#id`) | Needs the reference's `from` page: `is relative and needs a source page (\`from\`) to resolve against` otherwise. Judged as written first — no whitespace, control character, backslash or query, and each segment and the fragment spelled as the parser serializes it (`%2e%2e` is refused; `./` and `../` are resolved). Then resolved against the `from` page's prefixed URL and checked as a local link. Findings show both: `link "../x/" (resolved to "/guides/x/") …`. A `#id` alone is checked against the `from` page's rendered ids. |
| `href`, any local, under a `base` | Must lie inside the catalog's prefix (`/my-site`, `/my-site/…`; `/my-site-old/` is not), or: `names a path outside the site prefix "/my-site" — a browser would leave the site`. The prefix is stripped before the inventory lookup, because the build output has no prefix directory. At the root prefix every path is inside. |
| `from` | When given, validated for every target: an unknown or draft document, a non-string identity, or a `path` the catalog's path rule refuses is reported as `source page …`. Site-root and absolute hrefs, documents and resources do not read it. |

Anything else is reported: a page-relative path (`x/`) without `from`, a protocol-relative
`//host` path, a non-`https:` external URL, an empty href, an unknown target kind, and a `document` or
`resource` target whose `collection` or `id` is not a string (identities are
compared as given, never coerced).

`renderedIds` returns the ids a document's page rendered — the slugs of its
`render(entry)` headings, plus any element ids the consumer knows of. When it
returns `undefined` for a document, fragments into that document are not
checked.

## Coverage

These checks are bounded on purpose. They cover:

- the navigation tree, at `buildNavigation` and again over the build output;
- structured references the consumer passes in (a frontmatter `related:` list,
  an example's links), including fragments into catalog documents when rendered
  ids are supplied;
- every published page, source and local resource of the catalog, and the
  absence of every draft output.

They do **not** cover, in this milestone:

- links embedded in Markdown or MDX prose — nothing crawls page bodies;
- whether an external URL resolves — external links are syntax-checked only;
- links inside a consumer's custom components, or anything else not passed in.

Do not describe these checks as a full link checker.
