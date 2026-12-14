# Content: collections, URLs, navigation and resources

This chapter explains how a manifold site organizes what it publishes, using the
files [getting started](getting-started.md) copied from
[`examples/project-site`](../../examples/project-site/README.md). Every code
block here is a verbatim excerpt of a fixture file, and `pnpm run check:guide`
fails if a file drifts from its excerpt.

The exported names and every refusal are listed in the
[document catalog reference](../reference/documents.md) and the
[navigation reference](../reference/navigation.md). The reasons are in
[SPECS.md](../SPECS.md#documents-and-the-publication-catalog).

## The model in one paragraph

A **document** is an undated page: a guide, a manual chapter, an example. Each
belongs to a **collection** and has an `id` inside it, so `(collection, id)` is
its identity. The **catalog** admits every collection and resource of the site at
once, with the URL *you* choose for each document, and refuses the whole site if
any two things would land on one file. The **navigation tree** is a separate,
explicit list of what appears in what order. Your layouts render data that
manifold derives from both: breadcrumbs, previous/next links, tables of contents
and page metadata. manifold reads no file, builds no URL of its own and emits no
HTML.

Dated posts are a different model with its own chapter, [posts.md](posts.md). A
site can have both; see [posts and documents together](#posts-and-documents-together).

## Identity and origin

`src/site.ts` holds the site's identity. One constant is the origin, and
`astro.config.mjs` imports it, so Astro's `site` and manifold's `site` cannot
name two different origins:

<!-- manual:excerpt from="examples/project-site/src/site.ts" -->
```ts
/** The single origin. `astro.config.mjs` imports it, so `site` cannot drift. */
export const SITE_ORIGIN = 'https://kestrel.example';
```

**`site` is a bare origin.** `site` must be a bare `http(s)` origin such as
`https://kestrel.example`. A `site` with a path (`https://example.org/docs/`) is
refused. A site served under a path states that path separately, as its
[site prefix](#the-site-prefix).

A project site names an organization, not a person. `ORGANIZATION` in the same
file becomes the `author` and `publisher` of each page's JSON-LD
([publishing](publishing.md#page-metadata)).

## The site prefix

A site is served at the domain root (`/`) unless you give it a **path prefix**,
such as `/kestrel`, which serves it at `https://kestrel.example/kestrel/`. The
prefix is one setting, `base`, kept apart from `site`, as Astro keeps its own
`site` and `base` apart. `src/site.ts` reads it once, from `PROJECT_SITE_BASE`
at build time, and puts it on `SITE`:

<!-- manual:excerpt from="examples/project-site/src/site.ts" -->
```ts
export const SITE_BASE = normalizeBase(process.env.PROJECT_SITE_BASE);

export const SITE: PublishingSite = {
  site: SITE_ORIGIN,
  base: SITE_BASE,
```

`astro.config.mjs` imports the same two constants and passes them to
`manifoldDocs`, so Astro's `site` and `base` cannot disagree with manifold's:

<!-- manual:excerpt from="examples/project-site/astro.config.mjs" -->
```js
    manifoldDocs({
      site: SITE_ORIGIN,
      base: SITE_BASE,
      entry: `./src/manifold.${variant}.ts`,
      routes: MANIFOLD_ROUTES,
      sitemap: true,
      math: { unified, remarkMath, rehypeKatex },
      documentStylesheets: ['katex/dist/katex.min.css'],
    }),
```

The catalog takes `SITE.base` too ([the catalog](#the-catalog-urls-are-yours-validated-by-manifold)),
and every machine surface receives `site: SITE`. `manifoldDocs` validates that
`entry.site` agrees with `site` and `base`, and sets Astro's own `site` and
`base` from them. A surface also refuses a `site.base` that disagrees with the
catalog's `base`, naming both.

Build and verify with the same prefix. Unset, `PROJECT_SITE_BASE` is the root:

<!-- manual:excerpt from="examples/project-site/README.md" -->
```bash
PROJECT_SITE_BASE=/kestrel pnpm run build
PROJECT_SITE_BASE=/kestrel pnpm run verify
```

**One prefix has one spelling.** `normalizeBase`, from
`@maquinista-dev/manifold/content`, returns the canonical prefix:

- absent, `''` and `/` are the root, `/`;
- any other prefix has no trailing slash: `/kestrel`, `/kestrel/` and
  `/kestrel//` are the same prefix, `/kestrel`, because they are one prefix to a
  host and to Astro;
- otherwise a prefix is a path, held to the
  [path rules](#the-catalog-urls-are-yours-validated-by-manifold). A missing
  leading `/`, a `?` or `#`, whitespace, a backslash, an empty segment or a `.`
  or `..` segment is refused, naming the input.

A prefix that looks like a catalog path, such as `/posts`, is allowed. Catalog
paths are relative to the prefix, so the two cannot collide.

**Spell the prefix in unescaped ASCII.** Astro 7.4.1 cannot serve a prefix that
holds a percent-escape: its routes do not match, or its image URLs leave the
prefix. So manifold refuses a prefix whose canonical spelling holds `%`. That is
a literal `%`, any non-ASCII character (`/café`), and any reserved character
such as `$`, `&` or `+`. The build stops with this message:

<!-- manual:skip reason="an error message, held by the engine's own tests" -->
```text
base "/café" holds a percent-escape (canonical form "/caf%C3%A9"); Astro 7.4.1 cannot serve a prefix that holds a percent-escape, because its routes do not match or its image URLs leave the prefix. Spell the prefix in unescaped ASCII: letters, digits, "-", ".", "_" and "~".
```

Use letters, digits, `-`, `.`, `_` and `~`, as in `/kestrel` or `/docs/v2`.
The refusal follows Astro, not manifold. A later Astro peer that serves an
escaped prefix can lift it in a compatible release; the trigger is recorded in
[SPECS.md](../SPECS.md#the-site-prefix).

**Paths are prefix-free; URLs carry the prefix.** Everything you write as data
stays site-root-relative and prefix-free, exactly as at the root:
`resolvePath`, `resolveSource`, resource paths, reserved paths, the navigation
tree, `related:` entries and landing-page hrefs. The prefix is applied once,
where an absolute URL or a rendered href is produced, by `joinBase(base, path)`
from `@maquinista-dev/manifold/content`. `joinBase('/kestrel', '/guides/quick-start/')`
is `/kestrel/guides/quick-start/`, and `joinBase('/', path)` is `path`, so a
root build is unchanged. manifold's surfaces join the prefix themselves. Your
templates join it through one helper; the fixture's is `siteHref`:

<!-- manual:excerpt from="examples/project-site/src/site.ts" -->
```ts
export const siteHref = (href: string): string => (href.startsWith('/') ? joinBase(SITE_BASE, href) : href);
```

A shared layout renders at many depths, so it never writes a depth-relative
href (`../../x/`) or a literal root-anchored one (`/x/`) of its own. Every href
a template writes goes through the helper. How the host serves a prefixed build
is in [publishing](publishing.md#hosting-under-a-prefix).

## Collections and frontmatter

A collection is a directory of Markdown or MDX files that Astro's `glob` loader
reads. Where the directories are, and what they are called, is the site's
choice:

<!-- manual:excerpt from="examples/project-site/src/content.config.ts" -->
```ts
const documents = (base: string) =>
  defineCollection({
    loader: glob({ base: `./src/content/${base}`, pattern: '**/*.{md,mdx}' }),
    schema: siteDocumentSchema,
  });

export const collections = {
  guides: documents('guides'),
  manual: documents('manual'),
  examples: documents('examples'),
};
```

A file's `id` is its path under the collection directory without the extension.
`src/content/manual/getting-started/installing.md` is document
`(manual, getting-started/installing)`. A manual is an ordered collection, and
nested directories are ordinary ids.

Frontmatter is manifold's `documentSchema`, extended with fields of your own:

<!-- manual:excerpt from="examples/project-site/src/schema.ts" -->
```ts
export const siteDocumentSchema = documentSchema().extend({
  related: z.array(z.string()).default([]),
});
```

`documentSchema` requires a non-blank `title` and `description`, and accepts an
optional `updatedDate` and a `draft` boolean that defaults to `false`. **There is
no publication date**, and manifold never invents one. An extension field such as
`related` travels through to your templates, typed. Five names are reserved,
because manifold derives them: `collection`, `id`, `filePath`, `sourceFormat`
and `body`. An extension field with one of those names is refused by name.

## The catalog: URLs are yours, validated by manifold

`src/catalog.ts` builds the catalog from Astro's entries. The URL rule is one
function you write, `resolvePath`. Here every document is served at
`/<collection>/<id>/`:

<!-- manual:excerpt from="examples/project-site/src/catalog.ts" -->
```ts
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
```

The route that renders pages, `src/pages/[collection]/[...id].astro`, mirrors
this rule, and `pnpm run verify` proves that every catalog page was emitted. If
you change one and not the other, verification fails.

`buildDocumentCatalog` checks the whole site at once and throws **one** error
listing every problem. It refuses:

- a path that does not start with exactly one `/`, or that contains `?`, `#`,
  whitespace, a control character, a backslash, an empty segment, or a `.` or
  `..` segment. The percent-encoded forms of these are refused too, so
  `/a%20b/` is refused exactly like `/a b/`;
- **two things that would be one file.** Paths are compared after
  percent-decoding, Unicode NFC normalization and lower-casing, with any trailing
  slash removed. `/Guide/` and `/guide`, and `/%41/` and `/A/`, all collide. A
  page also claims the files a build writes for it (`<path>/index.html` and
  `<path>.html`), so a page at `/a/` and a download at `/a/index.html` collide
  too. The rule is stricter than URL equivalence on purpose: a false collision
  costs you a rename, while a missed one silently replaces a page on a
  case-insensitive file system;
- a source path whose extension is not the document's format (`.md` or `.mdx`);
- a reference to a resource id that was not admitted.

Pages, sources, downloads and reserved paths share one path space. **Drafts
claim their paths too**, so a collision is found while the page is still a draft,
not on the day it publishes.

### Reserved paths

Some URLs the site serves are not documents: the landing page and the fixed
machine surfaces. List them, and any document that lands on one is refused at
admission:

<!-- manual:excerpt from="examples/project-site/src/catalog.ts" -->
```ts
export const RESERVED_PATHS = ['/', '/llms.txt', '/llms-full.txt', '/robots.txt', '/sitemap-index.xml', '/sitemap-0.xml'];
```

A site that also publishes posts adds every post page and post source path here
([posts and documents together](#posts-and-documents-together)).

### Order is a decision

The catalog keeps exactly the order you pass. Nothing is sorted by date, title,
id or file name. This site orders documents by their place in the navigation,
then unlisted documents by id, because a loader's order is not a decision anyone
made:

<!-- manual:excerpt from="examples/project-site/src/catalog.ts" -->
```ts
function inSiteOrder(documents: SiteDocument[]): SiteDocument[] {
  const order = treeOrder(NAVIGATION);
```

That order is what `/llms.txt` and `/llms-full.txt` list.

## The navigation tree

`src/navigation.ts` is the one place reading order is declared. A node is a
labelled `group`, a `document` (by collection and id), or a `resource` (by id):

<!-- manual:excerpt from="examples/project-site/src/navigation.ts" -->
```ts
  {
    kind: 'group',
    label: 'Examples',
    children: [
      { kind: 'document', collection: 'examples', id: 'nightly-backup' },
      { kind: 'resource', id: 'sample-config' },
      { kind: 'resource', id: 'toml-spec' },
    ],
  },
```

**There is no free-form link node.** Every leaf is something the catalog
admitted, so every leaf can be checked. `buildNavigation` refuses, during the
build, a node naming a document the catalog does not hold, a draft, an unknown
resource, a document placed twice, a cycle, or a blank label. Rename a chapter
without updating the tree and the build stops, naming the node. A broken link
never ships.

The rest follows from the tree:

- **Breadcrumbs** are the chain of group labels, then the document.
- **Previous and next** follow depth-first declared order, across groups, and
  include documents only. A download between two chapters is not the next
  chapter.
- **A document need not be listed.** An unlisted page has no previous/next, and
  its breadcrumb chain is the page itself.
- **One place per document per tree.** A page shows one breadcrumb chain.

`createDocumentPageProps` (`@maquinista-dev/manifold/astro`) turns this into
props for the layout:

<!-- manual:excerpt from="packages/engine/src/astro/helpers.ts" -->
```ts
  const { previous, next } = adjacentDocuments(navigation, identity);
```

## Tables of contents

The table of contents comes from the headings Astro actually rendered.
manifold never computes a heading id of its own, so a TOC link cannot point at a
fragment the page does not have:

<!-- manual:excerpt from="packages/engine/src/astro/helpers.ts" -->
```ts
    toc: tableOfContents([...headings], toc),
```

`headings` is what `render(entry)` returns. The depth range is yours. Each
heading nests under the nearest earlier, shallower heading, so a skipped level
neither drops nor moves a heading. Two headings with the same id are refused
for the whole page, whatever the range, because a fragment reaches only the
first element with that id.

## Drafts

`draft: true` keeps a document out of every published output:

<!-- manual:excerpt from="examples/project-site/src/content/manual/reference/roadmap.md" -->
```markdown
---
title: Roadmap
description: Planned features that are not ready to publish.
draft: true
---
```

The catalog still **holds** drafts, with their exact paths, for two reasons. A
draft's path is checked for collisions now. And `pnpm run verify` can prove that
the draft's page and source files are absent from `dist/` by checking exactly
those paths, so a published `/manual/secret-sauce/` is never mistaken for a leak
of a draft `secret`. Every surface takes `publishedDocuments(catalog)` for
itself. The navigation tree may not place a draft.

## Markdown or MDX

Write Markdown unless a page needs a component. MDX costs something:

- **A compile dependency.** `.mdx` needs `@astrojs/mdx` in your dependencies.
- **A component means something only where it runs.** On the HTML page your
  layout supplies the component. On `/llms-full.txt`, a plain-text file, nothing
  runs, so each component needs a text fallback, or the build stops.
- **The raw source is MDX.** A reader who follows the page's `source` link gets
  the `.mdx` file as written.

The fixture's `configuring.mdx` chapter uses two components, and imports
nothing. One is a note:

<!-- manual:excerpt from="examples/project-site/src/content/manual/getting-started/configuring.mdx" -->
```markdown
<Note title="Times are local" note="Kestrel reads schedule times in the machine's local time zone, and skips a run that a clock change makes ambiguous." />
```

The other is a diagram ([diagrams](#diagrams)). A third component, `Figure`,
places a local image with a caption ([images](#images)). The page route
supplies all three from the chosen design
(`<Content components={{ Note, Diagram, Figure }} />`; see
[design](design.md#mdx-components)). The registry says what each component
means in plain text:

<!-- manual:excerpt from="examples/project-site/src/lib/components.ts" -->
```ts
export const COMPONENTS: ComponentRegistry = {
  Note: {
    htmlFallback: null,
    feedElement: 'aside',
    textFallback: (props) => {
      const title = asText(props.title);
      const note = asText(props.note);
      return `[note${title ? `: ${title}` : ''}] ${note}`.trim();
    },
  },
  Diagram: {
    htmlFallback: null,
    feedElement: 'img',
    textFallback: (props) => {
      const caption = asText(props.caption);
      const description = asText(props.description);
      return `[diagram${caption ? `: ${caption}` : ''}] ${description}`.trim();
    },
  },
  Figure: {
    htmlFallback: null,
    feedElement: 'img',
    textFallback: (props) => {
      const caption = asText(props.caption);
      const alt = asText(props.alt);
      return `[figure${caption ? `: ${caption}` : ''}] ${alt}`.trim();
    },
  },
};
```

`/llms-full.txt` flattens every `.mdx` body through this registry. An
**unregistered component**, an empty text fallback, or a fallback whose text did
not survive flattening is refused during the build, naming the document. A
component's meaning is never silently dropped. `htmlFallback` and `feedElement`
matter only for an RSS feed ([posts](posts.md#6-register-your-own-components)).
A document site without a feed still fills them in, because the registry shape
is shared.

### Mathematics

Mathematics needs Astro's **unified** Markdown processor, named explicitly with
`remark-math`, which parses it, and `rehype-katex`, which typesets it while the
site builds. Pass them to `manifoldDocs` via `math` along with
`documentStylesheets: ['katex/dist/katex.min.css']`, as the fixture's
`astro.config.mjs` does:

<!-- manual:excerpt from="examples/project-site/astro.config.mjs" -->
```js
import { unified } from '@astrojs/markdown-remark';
import sitemap from '@astrojs/sitemap';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
```

<!-- manual:excerpt from="examples/project-site/astro.config.mjs" -->
```js
      math: { unified, remarkMath, rehypeKatex },
      documentStylesheets: ['katex/dist/katex.min.css'],
```

`manifoldDocs` configures Astro's `markdown.processor` with `unified`, sets
Prism syntax highlighting with `mermaid` excluded (so an uncompiled mermaid
fenced block stays plain for the [diagram check](#diagrams) while Astro keeps
`math` excluded so formulas still reach `rehype-katex`), and imports
`katex/dist/katex.min.css` in the document route so Vite bundles the stylesheet
and its fonts into `_astro/`. Nothing is fetched from another origin.

`@astrojs/markdown-remark`, `rehype-katex` and `katex` must be in your own
dependencies, exact-pinned, because your config and your page import them
([the tutorial's pins](getting-started.md#2-create-the-project-and-its-pnpm-configuration)).
Then `$…$` in a `.md` or `.mdx` page is inline mathematics and a `$$` block is
display mathematics. The fixture's `reference/commands.md` and
`reference/storage.mdx` chapters have both, with fractions, subscripts, a sum,
a quantifier, set membership and matrices:

<!-- manual:excerpt from="examples/project-site/src/content/manual/reference/storage.mdx" -->
```markdown
$$
S_{\text{total}} = \sum_{i=1}^{n} \frac{k_{i} \, s_{i}}{r}
$$
```

**What the build emits.** Each formula becomes KaTeX's two renderings side by
side: MathML, which assistive technology reads and which keeps the TeX source
in an `<annotation encoding="application/x-tex">`, and KaTeX HTML marked
`aria-hidden="true"`, which is what is drawn. The stylesheet and its fonts are
bundled into your own `_astro/` directory. The page runs no script for
mathematics and fetches nothing from another origin. The raw `.md`/`.mdx`
source and `/llms-full.txt` keep the `$…$` and `$$` source as written.

**Pages, not feeds.** This recipe is proven for pages. No fixture builds an
RSS feed with typeset mathematics, so manifold makes no claim about how KaTeX's
output reads in a feed. The feed sanitiser's base allow-list (block prose HTML
plus MathML) is unchanged, and it is not widened for KaTeX's HTML
([posts](posts.md#6-register-your-own-components)).

**Dollar signs.** `remark-math` reads a `$` as the start of a formula when
another `$` follows it in the same paragraph. One price in a paragraph stays
text. Two need a backslash: `\$`. Dollar signs inside code stay code. The
fixture's storage chapter has all three, and its check requires each one to
stay text:

<!-- manual:excerpt from="examples/project-site/src/content/manual/reference/storage.mdx" -->
```markdown
A 2 TB disk costs about $60 at the time of writing.

Two disks cost \$60 and \$120, and the dollar signs stay text.
```

**Invalid TeX is a publication error.** `rehype-katex` does not stop the build
on TeX that KaTeX cannot parse, and on these pins nothing is printed. It
publishes the source in a `<span class="katex-error">` instead. The fixture's
`pnpm run verify` refuses any page that contains one, so a broken formula fails
CI and never ships.

**Check the typeset output, formula by formula.** The fixture's
`manifold.verify.ts` lists the formulas each page must typeset, in order, and
the text that must stay text:

<!-- manual:excerpt from="examples/project-site/manifold.verify.ts" -->
```ts
  'manual/reference/commands': {
    formulas: [
      { tex: 'J' },
      { tex: 'j \\in J' },
      { tex: '\\forall j \\in J : \\; k_{j} \\geq 1', display: true },
      { tex: 'F_{d}' },
      { tex: 'F_{d} < \\sum_{j \\in J_{d}} k_{j} \\, s_{j}' },
    ],
    literals: [
      { text: 'such as $4 per month' },
      { text: 'An escaped pair stays text too: $4 and $8.' },
      { code: 'kestrel doctor --root $KESTREL_HOME' },
    ],
  },
```

`manifold verify` (`@maquinista-dev/manifold/tools`) reads the TeX from each
formula's MathML annotation and compares the two lists. It does not search the page for dollar signs, so a
price that became a formula by mistake is reported as a formula nobody listed.
`pnpm run verify` fails when a listed formula is not typeset with both MathML and
KaTeX HTML, or is typeset in the wrong display mode; when a page typesets a
formula that is not listed, or leaves one as untypeset code; on a
`katex-error`; when a listed price, escaped dollar or code example is not text;
when the page links no local KaTeX stylesheet, or a stylesheet from another
origin; when a font that stylesheet names was not emitted, or comes from
another origin; when a page with mathematics runs a client script other than
JSON-LD or Manifold's exact canonical copy-code script; and when the raw source
or `/llms-full.txt` lost the authored TeX. When you write a formula, add it to
the list.

These checks prove structure, accessible semantics and the presence of every
asset. They do not prove that a formula *looks* right in a browser: spacing,
alignment, fonts at small sizes and line breaking are for a person to review.

**Without the explicit route, mathematics breaks, and it can break
silently.** Astro 7's default processor is satteri, which runs no remark
plugins. On that route:

- **Mathematics with braces fails the build.** `$\frac{a}{b}$` is read as an
  MDX expression, and the build stops with `ReferenceError: a is not defined`,
  or with a parse error when the braces do not hold a valid expression.
- **Mathematics without braces builds, and ships as literal text.**
  `$E = mc^2$` and a `$$ x^2 + y^2 $$` block compile without an error and
  render as ordinary paragraphs that still contain the dollar signs. Nothing
  in the build reports it.

The formula list catches the second case, because nothing on such a page is
typeset. manifold itself has no `verify` check for literal mathematics: the
check is your site's, as in the fixture. The route also changes how plain
`.md` pages render, such as smart punctuation and the escaping inside inline
code, so choose it before you publish rather than after.

This route is also why `@mdx-js/mdx` and `remark-math` are manifold's exact
peers: on it, your build compiles MDX with the same parser and plugin that
manifold flattens it with. On the default route manifold's parse was checked
to agree with the build for ordinary MDX (headings, links, components,
comments, expressions), but the peers do not guarantee it
([SPECS.md](../SPECS.md#dependency-policy-which-dependencies-become-peers)).

### Diagrams

A diagram is a **committed static SVG file** under `public/diagrams/`, placed
in an `.mdx` document with the `<Diagram>` component. The fixture's
`configuring.mdx` chapter has four on one page: a hand-written SVG and three
figures built with Typst ([below](#figures-with-typst)). All four are placed the
same way:

<!-- manual:excerpt from="examples/project-site/src/content/manual/getting-started/configuring.mdx" -->
```markdown
<Diagram src="/diagrams/backup-flow.svg" alt="How a Kestrel job runs, as a flow chart" caption="How a Kestrel job runs" description="The schedule starts a job. The job reads the source directory and writes a new snapshot to the destination. Then it counts the snapshots there. If there are more than keep, it deletes the oldest, but never the newest." />
```

All four props are required, and all four are literal strings: `src` is the
site-root path of the file, `alt` the accessible name, `caption` the visible
caption, and `description` the visible description that the image's
`aria-describedby` names. Each design renders them as an `<img>` inside a
figure, never as inline SVG:

<!-- manual:excerpt from="packages/engine/themes/harbor/Diagram.astro" -->
```astro
<figure class="hb-diagram" data-component="Diagram">
  <img src={themeSiteHref(base, src, Astro.site?.origin)} alt={alt} aria-describedby={describedBy} loading="lazy" decoding="async" />
  <figcaption>{caption}</figcaption>
  <p id={describedBy} class="hb-diagram-description">{description}</p>
</figure>
```

**Why an image, not inline SVG.** An SVG brings its own ids and, from many
tools, a `<style>` element and `style=` attributes. Inlined, those reach your
page and any feed built from it, and manifold's feed sanitiser refuses `style`
by design. Inside an `<img>`, the SVG keeps its styles and ids to itself, so two
diagrams on a page cannot collide, and nothing in it runs. Do not render an
imported `.svg` as an Astro component: that inlines it. Reference the file's
URL. The SVG's own `<title>` and `<desc>` are not exposed through `<img>`, so
they do not replace `alt` and the description.

#### Figures with Typst

The fixture builds its generated diagrams with **Typst**, one static binary that
draws node-edge diagrams, state machines, charts and technical figures with
formulas, with no browser and no network. Four packages cover
the kinds: `fletcher` (node-edge diagrams and flow charts), `diagraph` (Graphviz
layout, for state machines and graphs), `cetz-plot` (charts) and `cetz`
(geometry, Venn and Euler diagrams). Typst is not a dependency of your build:
the site builds from the committed SVG files. It runs only when you change a
figure, and then entirely from files in your repository.

**The inputs are declared, then vendored.** `figures/lock.json` records the
Typst version and, per platform, the release archive and binary SHA-256; every
package, including the ones the four import, with its tree SHA-256; and the
fonts with their SHA-256. The packages and fonts are committed under
`figures/packages/` and `figures/fonts/`. The binary is not: it is downloaded
once per machine.

**The theme.** Every figure imports `figures/theme.typ`, which pins the package
imports and sets the font, the palette and the stroke weights, so all figures
look alike:

<!-- manual:excerpt from="examples/project-site/figures/theme.typ" -->
```typst
#let palette = (
  ink: rgb("#1f2933"),
  muted: rgb("#52606d"),
  accent: rgb("#1d4ed8"),
  accent-soft: rgb("#dbe4fb"),
```

**Writing a figure.** A figure is a `.typ` file in `figures/` that starts from
the theme, and one entry in `figures/figures.json` that names it and its kind:

<!-- manual:excerpt from="examples/project-site/figures/job-states.typ" -->
```typst
#import "theme.typ": *
#show: figure-page
```

A `diagraph` graph takes its colours and line weights from the theme too:
`dot-defaults` turns them into Graphviz default attributes, so the DOT source
holds only the layout:

<!-- manual:excerpt from="examples/project-site/figures/job-states.typ" -->
```typst
#diagraph.render(
  "digraph { rankdir=LR bgcolor=\"transparent\" " + dot-defaults + "
```

<!-- manual:excerpt from="examples/project-site/figures/figures.json" -->
```json
    { "name": "job-states", "kind": "diagraph", "source": "figures/job-states.typ", "output": "public/diagrams/job-states.svg" },
```

**Running the build.** Three commands via the packaged `manifold figures` CLI, in this order:

<!-- manual:run id="figures" -->
```sh
pnpm exec manifold figures bootstrap
pnpm exec manifold figures build
pnpm exec manifold figures check
```

| Command | What it does |
|---|---|
| `pnpm exec manifold figures bootstrap` | The only network step. Downloads the Typst binary for your platform into `figures/.bin/` (keep that directory out of version control) and refuses it unless the archive and the binary have the locked SHA-256. Needs `tar` with xz support. |
| `pnpm exec manifold figures build` | Offline. Checks every input against the lock, compiles each figure with only the vendored fonts and packages while every fetch is refused, flattens the SVG into the inert subset using `@maquinista-dev/manifold/tools`'s packaged normalizer, scans it, and writes `public/diagrams/<name>.svg` and `diagrams/provenance.json`. Two builds write the same bytes. |
| `pnpm exec manifold figures check` | Offline, no binary. Says whether the provenance is still current. `pnpm run verify` (`manifold verify`) runs the same check when `figures: { enabled: true }` is set in `manifold.verify.ts`. |

Commit the figure source, the SVG and `diagrams/provenance.json` together. The
gate runs these commands in the materialized tutorial and requires the build to
reproduce the committed files byte for byte.

**Reading the provenance.** `diagrams/provenance.json` records what produced
each file: the compiler, the flags, every input digest, and each figure's
source and output digests.

<!-- manual:excerpt from="examples/project-site/diagrams/provenance.json" -->
```json
    "generator": {
      "name": "typst",
      "version": "0.14.2",
```

If a figure source, the theme, the packaged flattener, a locked package or font,
or the Typst version changes without a rebuild, `pnpm run verify` reports
**stale provenance** and names the remedy (`manifold figures build`). Because
every input is in your repository, a reviewer can rebuild and compare instead
of trusting a recorded run.

**Flattening, and what it promises.** Typst writes glyphs as `<symbol>` and
`<use>`, and `diagraph` embeds its Graphviz drawing as a base64 SVG `<image>`;
both are outside the inert subset. The flattener inlines them and refuses
anything it does not know. The repository's test holds it to a fixed visual
contract: for `fletcher`, `cetz-plot` and `cetz` figures not one pixel changes,
and for `diagraph` at most 2.5 %, with every label, every box and the clipping
preserved.

#### Moving from the Mermaid route

Earlier versions of the fixture generated
its diagram with Mermaid in a remote browser sandbox. If you copied that route, it
keeps working on its own. To move to Typst, change these files, all of them your
own:

1. **Copy the figure inputs** from
   [`examples/project-site`](../../examples/project-site/README.md):
   `figures/` (the lock, the vendored packages, fonts and licenses, the theme,
   `figures.json` and the figure sources). The figure runner and SVG flattener
   now ship in `@maquinista-dev/manifold` (`manifold figures`), so you do not
   copy `scripts/figures.mjs`, `scripts/flatten-svg.mjs`, or
   `scripts/diagrams.mjs`.
2. **Write your figures.** Replace each `.mmd` source with a `.typ` source in
   `figures/` and list it in `figures/figures.json`. Keep its output path, and
   the `<Diagram>` tags and your `manifold.verify.ts` `DIAGRAMS` list stay as
   they are.
3. **Enable Typst provenance verification in `manifold.verify.ts`** (which calls
   `typstProvenanceFindings` from `@maquinista-dev/manifold/tools` automatically):

<!-- manual:excerpt from="examples/project-site/manifold.verify.ts" -->
```ts
  diagrams: DIAGRAMS,
  images: IMAGES,
  figures: { enabled: true },
```

4. **Delete the Mermaid route:** `diagrams/mermaid.json`, the `.mmd` sources and
   `scripts/diagram-job.mjs`.
5. **Run the three commands above** (`pnpm exec manifold figures bootstrap`,
   `build`, `check`) and `pnpm run verify`. `manifold figures build` rewrites
   `diagrams/provenance.json` whole, so the Mermaid record leaves with it.

#### What `pnpm run verify` checks, and what it cannot

The fixture's `manifold.verify.ts` lists the diagrams each page must show, with
their words:

<!-- manual:excerpt from="examples/project-site/manifold.verify.ts" -->
```ts
    {
      src: '/diagrams/backup-flow.svg',
      alt: 'How a Kestrel job runs, as a flow chart',
      caption: 'How a Kestrel job runs',
```

`manifold verify` (`@maquinista-dev/manifold/tools`) fails when a listed diagram is not on its page as an
`<img>` in a `Diagram` figure, in order, or a diagram is not listed; when the
`alt`, caption or described text is not the listed one; when authored content
has an inline `<svg>` or a fenced `mermaid` block (a code block is not a
diagram); when the file was not emitted, comes from another origin, or leaves a
positive inert subset: an element not on its list (so any script,
`foreignObject` or link), a namespace prefix, an event handler, a non-fragment
`href` or `url()` in any quoting or encoding, a CSS escape, markup inside
`<style>`, a DOCTYPE or CDATA; when a page with diagrams runs a client script
other than JSON-LD or Manifold's exact canonical copy-code script; when
`/llms-full.txt` lacks the registry text or the raw source lacks the
`<Diagram src>` reference; and when a figure's provenance is stale. It checks
each design's build on its own, so a design that changes only an `alt`
attribute fails too.

**Limits.** The checks prove structure, accessible text, provenance and that
flattening preserved the drawing. They do not prove that a figure says what you
meant. Text in a Typst figure is outlined glyphs from the vendored font, so the
reader's fonts do not change it.

**Feeds.** The fixture has no feed. If your site has one, a diagram reaches it
as `<figure>`, `<img src alt>` and `<figcaption>`, which the base allow-list
already admits, and manifold makes the `src` absolute against your origin
(proved by the feed tests in `packages/engine/test/surfaces.test.mjs`).
`aria-describedby` is not in the base allow-list for `<img>`; add it through
your feed sanitiser extension if you keep the description link in the feed.
Nothing about the policy is widened for diagrams.

### Images

A document image is a **local file beside the content that uses it**, under
`src/content/**/images/`, not under `public/`. That puts it on Astro's asset
route. The build resolves the file and hashes it into `_astro/`. It writes the
file's intrinsic `width` and `height` onto the `<img>`. And it **stops** on a
reference to a file that does not exist, with `ImageNotFound`. Nothing is
fetched from another origin, and the page runs no script for an image. Raster
files go through `sharp`, Astro's default image service, which you declare
([getting started](getting-started.md#2-create-the-project-and-its-pnpm-configuration)).

There are two ways to place one. **Markdown image syntax** works in `.md` and
`.mdx`. The fixture's `installing.md` has a PNG screenshot:

<!-- manual:excerpt from="examples/project-site/src/content/manual/getting-started/installing.md" -->
```markdown
![Output of kestrel doctor: two jobs found, and both destinations are writable](./images/doctor-output.png)
```

Astro converts a raster file to WebP and copies an SVG file as it is. Both
become an `<img>` with `alt`, `width` and `height`.

**A figure** adds a caption. In an `.mdx` document, import the file and pass
it to the `Figure` component with literal `alt` and `caption` props. The
fixture's `storage.mdx` does this:

<!-- manual:excerpt from="examples/project-site/src/content/manual/reference/storage.mdx" -->
```markdown
import usageChart from './images/usage-chart.png';
```

<!-- manual:excerpt from="examples/project-site/src/content/manual/reference/storage.mdx" -->
```markdown
<Figure src={usageChart} alt="Bar chart: the space needed grows by 2 GB for each snapshot kept, from 2 GB at keep = 1 to 14 GB at keep = 7" caption="Space needed for a 2 GB source, by keep" />
```

The import is the asset, not a component: a content file still imports no
code. Each design renders the figure around Astro's `<Image>`:

<!-- manual:excerpt from="packages/engine/themes/harbor/Figure.astro" -->
```astro
<figure class="hb-figure" data-component="Figure">
  <Image src={src} alt={alt} widths={widths} sizes={widths ? '(max-width: 48rem) 100vw, 46rem' : undefined} />
  <figcaption>{caption}</figcaption>
</figure>
```

**Alt text and captions.** An informative image needs non-empty alt text. A
figure is always informative, and needs both `alt` and `caption`. The caption
is visible text under the image; the alt text is what a screen reader reads
instead of the image. Neither replaces the other. The packaged themes call
`figureWords` from `@maquinista-dev/manifold/themes`, which stops the build when
either prop is missing or blank. Do not reuse the caption as the alt text.

**Decorative images.** A purely decorative image has empty alt text, so a
screen reader skips it: `![](./images/rule.svg)`. But a forgotten alt text is
the same `alt=""` in HTML. The page alone cannot tell them apart, so your
verification config decides. The fixture lists every image each page must show,
and marks the decorative ones:

<!-- manual:excerpt from="examples/project-site/manifold.verify.ts" -->
```ts
    { kind: 'markdown', source: './images/rule.svg', decorative: true },
```

An entry is informative, with its `alt`, or `decorative: true`, never both. An
`alt=""` on an informative entry is reported as **missing alt text**, an image
that is not listed is reported as unexpected, and the raw source must say
`![](…)` exactly where the list says decorative. A figure is never decorative.

**An SVG image is not inline SVG.** An SVG file shown through `<img>` runs no
script, fetches nothing, and keeps its styles and ids to itself. Astro also
lets you render an imported `.svg` as a component. That **inlines** its markup
into your page, where its styles and any script would apply. Do not: pass the
import to `<Figure src={…}>`, which renders an `<img>`. The check reports any
inline `<svg>` in authored content, and holds each SVG image to the same inert
subset as a diagram ([diagrams](#diagrams)).

**`srcset`: supported, and every candidate is checked.** A design may offer a
raster figure at several widths. Harbor passes `widths` and `sizes` to
`<Image>` and gets a `srcset` with a 480 and a 960 pixel file. An SVG scales by
itself and gets one `src`. Ledger uses one `src` everywhere. Markdown images
have one `src` too, because the fixture sets no global `image.layout`. When an
`<img>` has a `srcset`, the check requires **every candidate** to be emitted
from the listed file, each `w` descriptor to equal that file's intrinsic width, its ratio to match,
and `sizes` to be stated. A check of `src` alone would pass a page whose
smaller candidate is missing, or is another image. **A feed drops `srcset` on purpose**, and keeps
one absolute `src`: the candidates are relative to your site, and a feed
reader would resolve them against its own page (`feedSanitiserPolicy` in
manifold's `render.ts`). The fixture has no feed.

**Raw sources and `/llms-full.txt`.** A Markdown image reaches both verbatim,
`![alt](./images/doctor-output.png)`. The reference is the path as the author
wrote it, relative to the content file. It is not a URL on your site, and a
reader of the raw source cannot fetch the image through it. A figure's raw
`.mdx` keeps the `import` of its file and the literal `alt` and `caption`.
`/llms-full.txt` has no import and no component: the registry's text fallback,
`[figure: caption] alt`, carries the figure's words.

**What `pnpm run verify` checks.** `manifold verify` (`@maquinista-dev/manifold/tools`) fails when a listed
image is not on its page, in order, as the listed kind and from the listed
file (an SVG must stay SVG), or an image is not listed; when alt text is
missing, empty without a decorative declaration, or not the listed text; when
a decorative image has alt text or no `alt` attribute; when a figure has no
caption, another caption, or not exactly one `<img>`; when `width` and `height`
are missing or in another ratio than the file; when a `srcset` candidate is
missing, comes from another file, has a `w` that is not its width, or another ratio, or `sizes` is
missing; when a file was not emitted or comes from another origin; when an SVG
image leaves the inert subset; when a page with images runs a client script
other than JSON-LD or Manifold's exact canonical copy-code script; and when the
raw source or `/llms-full.txt` lost an image's reference or words.
It checks each design's build on its own, so a design that changes only an
`alt` attribute fails too.

**Limits.** The check reads PNG, WebP, JPEG and SVG sizes, and reports any
other output format rather than passing it. It proves that your words and
files reach the reader, not that an image looks right or that its alt text is
a good description. Remote images, an image CDN, generated images and uploads
are outside the recipe.

## Downloads

A download is a **local resource**: a file the build emits at a site-root path.
Put the file under `public/` and declare it:

<!-- manual:excerpt from="examples/project-site/src/catalog.ts" -->
```ts
  {
    kind: 'local',
    id: 'sample-config',
    path: '/downloads/kestrel.example.toml',
    mediaType: 'application/toml',
    title: 'Sample kestrel.toml',
  },
```

manifold never reads, copies or bundles the file. The declaration puts its path
in the catalog's path space, so the collision checks apply to it. It lets a
document reference the file by id, and lets the navigation tree list it. And it
lets `pnpm run verify` prove the file was emitted. The fixture's "Examples" group
lists the download beside the example that uses it.

## External references

An **external resource** is a link to another site:

<!-- manual:excerpt from="examples/project-site/src/catalog.ts" -->
```ts
  {
    kind: 'external',
    id: 'toml-spec',
    url: 'https://toml.io/en/v1.0.0',
    mediaType: 'text/html',
    title: 'TOML v1.0.0 specification',
  },
```

It must be an absolute `https:` URL on another origin, with no credentials. It is
a **link only**: never fetched, never bundled, and never checked for
availability. A resource "on another site" that is actually on your own origin is
refused, because it is a local file and must be declared as one.

## Structured references versus prose links

There are two ways to link, and only one is checked.

A **structured reference** is a link kept in data: a navigation leaf, a
`related:` entry, a landing-page `href`. Your conformance script hands these to
manifold's `referenceTargetsResolve`, which checks each against the build:

<!-- manual:excerpt from="examples/project-site/src/content/guides/quick-start.md" -->
```markdown
related:
  - /manual/getting-started/configuring/#schedules
  - /examples/nightly-backup/
  - ../../manual/getting-started/installing/
```

A **prose link** is a link written in the Markdown body, such as the
`[TOML](https://toml.io/en/v1.0.0)` link in `configuring.mdx`. Nothing checks
prose links: not manifold, and not this site's conformance script. If a link
matters, keep it in data. Exactly what is checked is listed in
[publishing](publishing.md#verify-what-is-checked-and-what-is-not).

## Links under a prefix

A browser resolves a root-anchored link, `/guides/quick-start/`, against the
origin, not against the prefix. Astro leaves an href exactly as written. So on a
site served at `/kestrel`, that link leaves the site. Choose the link form by
where the link is written:

| The link is written in | Write | Why |
|---|---|---|
| a content body: Markdown or MDX prose | a **document-relative** link: `../../manual/getting-started/installing/`, `./file.pdf`, `#steps` | It resolves against the page's own URL, so it stays under any prefix. The same file works at the root and under every prefix. |
| data that a template renders: navigation, `related:`, landing copy | a prefix-free site-root path, or a document-relative link | The template joins the prefix onto a site-root path (`siteHref`) and writes a relative link as it is. |
| a template | `joinBase(SITE.base, path)`, through one helper | A layout renders at many depths, and depth arithmetic differs per page. |

**A site-root link in content must carry the prefix.** A root-anchored link
that a template does not rewrite, such as one in a content body or in a post
that a feed carries, is used exactly as written. On a site served at `/kestrel`
it must be written `/kestrel/guides/quick-start/`, and then the file works only
at that prefix. Prefer the document-relative form.

**Verification resolves a document-relative link against its page.** A
structured reference names the page it is written on in `from`: a document
identity, or a prefix-free path such as `{ path: '/' }` for the landing page.
manifold resolves the href against that page's prefixed URL, as a browser
would. The fixture forwards each `related:` entry with its document, and passes
the href the page renders:

<!-- manual:excerpt from="examples/project-site/manifold.verify.ts" -->
```ts
      entry.document.related.map((href) => ({
        source: `${entry.document.collection}/${entry.document.id} related`,
        from: entry.document,
        target: { kind: 'href' as const, href: siteHref(href) },
      })),
```

Under a prefix, every local link must lie inside it: equal to the prefix, or
under it followed by `/`. `/kestrel-old/` is outside `/kestrel`. Three findings
follow from the rules above:

- a relative href without `from` is a finding: it "is relative and needs a
  source page (`from`) to resolve against";
- a site-root href that omits the prefix "names a path outside the site
  prefix", because a browser would leave the site. So does a relative href that
  climbs above the prefix, such as `../../../outside/` from
  `guides/quick-start`. The finding shows both forms:
  `link "../../../outside/" (resolved to "/outside/") names a path outside the site prefix "/kestrel" — a browser would leave the site`;
- a `from` that names an unknown document, a draft or a malformed path is a
  finding on that reference, whatever its href.

At the root prefix every local path is inside the prefix, so a root build only
gains the resolution of document-relative links that name their page.

**What stays as the author wrote it.** A raw source (`.md`, `.mdx`) and the
document text in `/llms-full.txt` are the author's text: manifold does not
rewrite their links, so a prefix-free path in them stays prefix-free. Prose
links are still not checked. A root-anchored prose link under a prefix
therefore ships broken with every check passing, which is the reason to write
prose links document-relatively.

## Adding things

| To add | Edit |
|---|---|
| a page in an existing collection | a new file under `src/content/<collection>/`, and one line in `src/navigation.ts` if it should be listed ([getting started, step 4](getting-started.md#4-add-a-page-of-your-own)) |
| a download | the file under `public/`, a `local` entry in `RESOURCES`, its id in `RESOURCE_REFERENCES` for each document that uses it, and optionally a `resource` node |
| an external reference | an `external` entry in `RESOURCES`, and the same references |
| a collection | a directory under `src/content/`; an entry in `collections` (`src/content.config.ts`); the name in `COLLECTIONS` and a heading in `COLLECTION_TITLES` (`src/catalog.ts`); and an explicit `WebPage` or `TechArticle` claim in `SCHEMA_TYPES` (`src/site.ts`). Both `src/manifold-base.ts` and `manifold.verify.ts` follow `COLLECTIONS` by themselves |

None of these touches a layout or manifold. The page routes are generic over
collections, so none of them changes either.

**Most omissions fail the check, and the rest fail the build.** Every map keyed
by collection name (`COLLECTION_TITLES` and `siteCatalog` inputs) is typed
`Record<CollectionName, …>`, so after you add a name to `COLLECTIONS`, a missing
`COLLECTION_TITLES` heading fails `pnpm run check`, naming `src/catalog.ts`
(`ts(2741): Property '…' is missing`). Because `src/manifold-base.ts` loops over
`COLLECTIONS` via `getCollection`, both `src/manifold-base.ts` and
`manifold.verify.ts` pick up the new collection automatically; if you also add
an explicit `WebPage` or `TechArticle` claim in `SCHEMA_TYPES` (`src/site.ts`),
every document page in that collection gets your explicit schema type rather
than falling back to `defaultSchemaType`. Each of these places holds a decision,
such as a heading or a metadata claim, that only you can make.

## Posts and documents together

A site may publish dated posts and documents side by side. Three rules keep them
apart:

1. **Reserve the post paths.** Pass every post page path and post source path in
   `reservedPaths`, so a document can never be admitted onto a post's URL. The
   collision rule is the catalog's; you only hand it the paths.
2. **One `/llms.txt` and one `/llms-full.txt`.** Pass your posts to
   `renderDocumentLlmsIndex` and `renderDocumentLlmsFull` through their optional
   `posts` input. The order is fixed: documents first, grouped by collection in
   catalog order, then posts in the order given. Each post line is byte-for-byte
   what the post renderers emit. A URL that would be listed twice is refused,
   never silently deduplicated.
3. **RSS stays posts-only.** `renderFeed` takes posts. Documents have no date,
   and a feed needs one.

The type-checked form is in the
[surfaces reference](../reference/document-surfaces.md#sites-with-posts-and-documents).
