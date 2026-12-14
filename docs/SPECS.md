# The manifold contract

This document defines manifold's boundary: what the package owns, what a
consumer owns, and where the line between them runs. It is the contract every
change here is argued against.

It answers four questions, and it is finished when a fresh implementer can
answer all four from it alone:

1. **Where does a responsibility belong** — manifold, project input, project
   presentation, verification, or delivery?
2. **Which dependencies are legal** — what may import what, and in which
   direction?
3. **Which observable outputs must not change** when the implementation moves?
4. **Where does the boundary run across repositories**, and how is the package
   named, versioned, and distributed across it?

This document lives with the code it governs, because a contract a consumer
owns is a contract the package can violate.

The [file](#file-classification) and [check](#check-classification) classification
tables are worked through a reference consumer publication's file layout so a
reader can see the boundary on concrete paths rather than in the abstract —
those tables mark a consumer's own decisions as **site policy** or
**site presentation**, never as manifold guarantees. Several sections record
design decisions with the alternative that was rejected. Where a decision here
proves wrong, change it here **in the merge request that acts on it**, and
record the reversal rather than deleting the old reasoning.

**Relationship to the other documents.** The [consumer manual](manual/README.md)
is the how-to: building a consumer from an empty directory, executed in CI.
[INTEGRATION.md](INTEGRATION.md), the former guide's path, now points into it.
[DEPLOYMENT.md](DEPLOYMENT.md) is the release runbook. Each consumer owns its
own editorial and presentation decisions (for example, extending the feed
sanitiser's base allow-list with site-specific SVG geometry); this document
defines the reusable manifold contract.

---

## The divisions, at a glance

```mermaid
flowchart TD
    subgraph consumer["The consumer's repository"]
        inputs["<b>Project inputs</b><br/>SITE identity · licences · nav<br/>editorial content · assets<br/>component registry contents"]
        root["<b>Composition root</b><br/>astro.config.mjs<br/>thin route files"]
        html["<b>Project-owned presentation</b><br/>layouts · components · styles<br/>index / about templates"]
        delivery["<b>Delivery</b><br/>image · transport · deploy tree<br/><i>reads only dist/</i>"]
    end

    subgraph manifold["@maquinista-dev/manifold"]
        core["<b>Publishing core</b><br/>/content · /metadata · /render<br/>schema invariants · draft filtering<br/>MDX flattening · sanitiser policy"]
        machine["<b>Machine + syndication renderers</b><br/>/surfaces<br/>feed · llms.txt · llms-full.txt<br/>robots.txt · raw source"]
        verify["<b>Verification</b><br/>/verify<br/>contract assertions"]
    end

    inputs --> root
    root --> core
    root --> machine
    root --> html
    html --> core
    machine --> core
    verify -.->|"asserts over"| built["<b>dist/</b><br/>the built artifact"]
    root --> built
    html --> built
    machine --> built
    built --> delivery

    core -.->|"never"| inputs
    core -.->|"never"| html

    classDef pkg fill:#eef4ff,stroke:#5a7fc0,color:#12305e
    classDef con fill:#fff8ee,stroke:#c09a5a,color:#5e4412
    classDef art fill:#f2f2f2,stroke:#888,color:#333
    class core,machine,verify pkg
    class inputs,root,html,delivery con
    class built art
```

The two dotted `never` edges are the boundary: **the core imports no project
value and no renderer**, and a machine renderer imports no other renderer.
Everything else is ordinary composition. The full edge table is in
[Dependency direction](#dependency-direction); the reasoning for each division
is below.

---

## The mental model: three divisions, one composition root

Manifold is organised as **three product divisions**, with verification
crossing all of them and delivery downstream of them
(locked decision,
2026-09-02).

- **Project inputs** — everything a consumer supplies: identity and
  configuration, editorial content, assets, and the project's own component
  registry. These carry no publication logic; they are data and declarations
  the core reads.
- **Publishing core** — the shared, reusable publication behaviour: the content
  schema and its invariants, draft filtering and placeholder launch-gate
  validation (two distinct operations — see Published content), verbatim source
  reading, MDX-to-plain-text flattening, the feed sanitiser policy, and the
  metadata builders. This is the correctness a second consumer inherits without
  copying.
- **Independent renderers** — the surfaces that turn published content into
  bytes. This division has **two sub-families**, and the whole division is what
  is meant by "independent renderers":
  - **Project-owned HTML presentation** — the layouts, components, and page
    templates (`index`/`about`). Project-owned, because HTML templates stay
    with the consumer.
  - **Machine and syndication renderers** — the feed, `llms.txt`,
    `llms-full.txt`, `robots.txt`, and sitemap.

  Both sub-families consume core contracts and project inputs. The core imports
  no renderer of either kind. A **machine renderer imports no other renderer**;
  ordinary composition *within* the presentation family (a layout importing a
  component) is normal and stays legal. The composition root imports renderers
  to wire them into routes. "Project presentation" is thus the project-owned
  portion of this division, **not a fourth division**.

**The site is the visible composition root.** `astro.config.mjs` and the thin
route files under `src/pages/` wire inputs, core, and renderers together with
explicit, typed Astro composition (locked decision, 2026-09-02). A human traces
how a page is built by reading the consumer project, not by discovering an
injected route or expanding a template-configuration API. There is deliberately
no such API — see [Package and subpath boundaries](#package-and-subpath-boundaries).

**Verification is cross-cutting**, not a peer product module. The checkers in
`scripts/` read the *built output* of every division and assert the contract
rules over it, separated into manifold-owned contract checks and project-owned
policy checks., not this one.

**Delivery is downstream**, and it has two layers that must not be conflated:

- **Artifact production and verification** legitimately consume source. The CI
  build job runs a frozen install and `build` over the repository and checks
  the result. This layer *makes* the verified artifact.
- **Runtime and deployment delivery** consume only the finished static artifact
  (`dist/`). The static host or container serves those exact bytes and rewrites
  nothing. This layer never reads source, schema, or renderer internals.

**Those two layers belong in different stages rather than one combined image
build.** Rebuilding a site inside a runtime image couples deployment to the Node
version, lockfile, and workspace layout. Packaging only the already-verified
static artifact ensures production happens once and what was checked is what
ships. See [Delivery and the static artifact](#delivery-and-the-static-artifact).

---

## Dependency direction

The legal dependency edges, and the illegal ones that would leak project
identity or presentation back into manifold:

The legal **import** edges, one importer per row. Each "may import" cell is a
*set* of independent targets, not a chain — reading across a row never implies a
transitive import (the core appearing in a renderer's row does not give the core
an edge of its own; its own row is authoritative).

| Importer | May import | May **not** import |
|---|---|---|
| **Composition root** (`astro.config.mjs` + `src/pages/*` route glue) | the publishing core; renderers (both sub-families); project inputs | — it is the wirer, and nothing imports it |
| **HTML presentation** (layouts, components, `index`/`about`) | the publishing core; project inputs; **other presentation components** (a layout imports a component — intra-family composition) | any machine/syndication renderer |
| **Machine/syndication renderer** (feed, `llms`, `llms-full`, `robots`, sitemap) | the publishing core; project inputs | **any other renderer** — of either sub-family |
| **Publishing core** | nothing from the other divisions — project inputs arrive as typed parameters | any renderer; any concrete project **value** |
| **Project inputs** (`SiteConfig`, component registry, content schema) | manifold contract **types/builders** only, to conform to a contract | any concrete project value |

Not import edges — data / artifact flow, listed so the picture is complete:

- **Verification** reads `dist/`, `package.json`, and content as **data**; it
  imports no core or renderer module.
- **Delivery** production (CI build) makes `dist/` from source and
  verifies it; runtime delivery serves or ships `dist/` only, without reading
  source.

The rules that make this precise:

- **The core may not import project inputs by name.** It receives them —
  `SiteConfig`, the content collection, the component registry — as arguments
  or typed parameters. A core module that reads `SITE.author` or a specific
  post is not reusable; it has absorbed the consumer.
- **The composition root imports everything; nothing imports the composition
  root.** A route adapter under `src/pages/` may import renderer public APIs,
  the **publishing core** directly (`[...slug].md.ts` imports `post-source`
  today), and project inputs, and wire them together — that is its one job.
- **The core imports no renderer of either sub-family.** The feed renderer
  consumes the core's sanitiser policy and the project's registry; the core does
  not know a feed exists. A page template imports the core's metadata builders;
  the core never imports a layout. The core's independence from renderers is
  what makes it reusable.
- **A machine renderer imports no other renderer; presentation composes within
  itself.** `llms-full.txt` does not know the feed exists — their independent
  draft-filtering is deliberate duplication (Drafts).
  But a layout importing a component is ordinary composition *within* the
  presentation sub-family and stays legal; the no-cross-renderer rule is about
  keeping the machine surfaces independent, not about banning HTML composition.
- **Project-owned inputs may import manifold contract *types and builders*, never
  the reverse.** A project's `SiteConfig`, component registry, and content
  schema import manifold's contract types (and any schema/registry *builder*
  manifold exports) so they *conform*; that type dependency is legal and
  one-directional. The core still imports no concrete project **value** — the
  distinction is type-vs-value, and it is what lets manifold be typed against
  a consumer it has never seen.
- **Verification depends on built output, not on source.** A checker reads
  `dist/`, `package.json`, and the content sources as *data*; it does not import
  renderer or core modules to shortcut a check. This is why every rule is
  asserted over the artifact a reader actually receives.
- **Delivery's runtime layer depends only on `dist/`; its production layer
  makes `dist/`.** Runtime delivery reads no source, schema, renderer, or
  checker — `dist/` is its sole interface. The CI build job *does* consume
  source, because producing and verifying the artifact is its job; that is
  artifact production, not runtime delivery. When packaging a static container
  image, an allow-list `.dockerignore` (naming only `dist/` and the static
  server config) enforces that separation at the build context boundary so
  source is not present for runtime delivery to use.

---

## The minimal contracts

Four typed contracts are the shared vocabulary between a consumer and the
manifold. "Minimal" is load-bearing: each contract names only what two consumers
demonstrably need, and nothing is added on the strength of one consumer alone
(guiding principle).

A fifth, [Documents and the publication catalog](#documents-and-the-publication-catalog),
sits beside published content for undated, consumer-routed pages. The packed
external fixture `examples/project-site` proves it end to end: it builds a
catalog, navigation, document discovery and the document surfaces from a
verified archive, outside this repository, in two presentation variants
(`pnpm run check:project-site`; see [Repository topology](#repository-topology)).

### SiteConfig

The consumer-owned project identity and configuration shape (for example,
`SiteConfig` and `SITE` in `examples/tidepool/src/consts.ts`, with the origin
`SITE_ORIGIN` imported by `astro.config.mjs` so the build `site` cannot drift).
The consumer owns this whole object and passes its values into manifold's
narrower public input types (`PublishingSite`, `SiteIdentity`,
`DocumentSiteIdentity`, and `DocumentCatalogInput`).

| Field | Source today | Owner | Notes |
|---|---|---|---|
| `site` (origin URL) | `SITE.site` (from `SITE_ORIGIN`) | project | absolute origin; `astro.config.mjs` imports `SITE_ORIGIN` so the build `site` cannot drift; every machine surface fails without it |
| `base` (path prefix) | the consumer's config object | project | optional; absent is the domain root `/`. Astro's `base` is derived from the same object; canonicalised by `normalizeBase` (see [The site prefix](#the-site-prefix)) |
| `title`, `description`, `lang` | `SITE.title`, `SITE.description`, `SITE.lang` | project | site-wide identity |
| `author` | `SITE.author` | project | attributed in `Person` JSON-LD; a name, never the bare domain |
| `contentLicense` | `SITE.contentLicense` | project | the writing's terms; travels with the writing — the feed `<copyright>`, both `llms*.txt`, the footer, and About. Manifold checks it is present, structured, and consistently propagated; any *specific* licence grant (such as CC BY 4.0) is site policy, not a manifold invariant (see below) |
| `codeLicense` | `SITE.codeLicense` | project | the software grant (MIT); surfaced **only** by project-owned page presentation (`Footer`, About) and the repository `LICENSE` file — **not** on the feed or `llms*.txt`. Manifold must not instruct a machine renderer to publish it, or a later ticket would change machine-output bytes and break byte-equivalence |
| `navLinks` | `SITE.navLinks` | project | secondary destinations only |
| `contact` / `sameAs` | deliberately absent | project | the sole source of `Person.email` / `Person.sameAs` in the profile JSON-LD (see [Metadata and discovery](#metadata-and-discovery)) **when set** — **missing beats wrong**, so manifold treats absence as valid, omits the property, and never defaults it |

Minimal shape (indicative types; the exact export spelling is
consumer-supplied):

```ts
type SiteConfig = {
  site: string;             // required — absolute origin URL
  base?: string;            // optional — path prefix, e.g. "/my-site"; absent is "/"
  title: string;            // required, non-blank
  description: string;      // required, non-blank
  lang: string;             // required — e.g. "en"
  author: string;           // required, non-blank — a name, never the bare domain
  contentLicense: {         // required, structured, non-empty
    name: string;
    url: string;
    summary: string[];      // what it permits, in this publication's words — one line each
  };
  codeLicense: string;      // required — the software grant, e.g. "MIT"
  navLinks: { href: string; label: string }[];    // may be empty
  contact?: string;         // optional — absent is valid, never defaulted
  sameAs?: string[];        // optional — absent is valid
};
```

Manifold owns the *rules* over these values (the **content** licence must be
stated on the footer, feed, and both `llms*.txt` — the surfaces that carry the
writing away; the author must not be the domain). The project owns the
*values*. Manifold must not hard-code a default author, title, or licence — a
consumer that omits a required field fails the build; it does not inherit a
default licence from another site. The **code** licence is not a machine-surface obligation: it
is a project-presentation and repository concern, and the contract keeps the two
grants apart so no extraction ticket adds a licence to a surface that does not
carry it today.

**Licence policy ownership — manifold is licence-agnostic.** A reusable publishing engine
cannot require CC BY 4.0 specifically, or Tidepool's
second consumer could not publish under a different licence. So the split is:

- **Engine invariant:** a `contentLicense` is present, structured, and non-empty,
  and is stated *consistently, from that one source,* on every carrying-away
  surface (feed `<copyright>`, both `llms*.txt`, footer, About). Manifold
  validates presence and consistent propagation — the "four copies cannot
  disagree" guarantee — for *whatever* licence the consumer supplies.
- **Consumer site policy** (site-specific checks kept outside manifold)
  manifold-contract checks): the licence *is exactly* the CC BY 4.0 deed; the
  repository grants (`LICENSE` MIT, `LICENSE-CONTENT` CC BY 4.0) name the same
  holder; and every vendored licence under `public/` (the font's `OFL.txt`) is
  named. These are value checks over *this* project's chosen licence, not manifold
  invariants — a different consumer keeps the propagation guarantee and chooses
  its own deed. This keeps the contract licence-agnostic: a project supplies its
  own licence, and site policy stays outside manifold.

### Published content

The content collection schema and the filters that decide what publishes. The
schema (`src/content.config.ts`) is the admission gate; manifold owns its
invariants, the project owns the posts and may extend the frontmatter.

- **Engine-owned invariants:** `title` and `description` non-blank; `heroAlt`
  required whenever `heroImage` is set; `draft` and `placeholder` are declared
  booleans, defaulting to `false`; the loader takes `**/*.{md,mdx}` so a post in
  a subdirectory is still a post.
- **Engine-owned filtering:** every generated surface excludes `draft: true`
  **independently** (the filter is duplicated on purpose, not centralised —
  Drafts); the build emits no file named for a draft.
- **Engine-owned launch gate:** a *published* placeholder (`placeholder: true`
  without `draft: true`) fails the release gate; the gate runs only on a release
  branch. See The launch gate.
- **Project-owned:** the posts themselves, and any additional frontmatter a
  consumer's templates read. A consumer may add fields; it may not remove an
  invariant manifold asserts.

Minimal shape of the **normalised post** every renderer consumes — the frontmatter
fields plus the identity/source the routes and machine surfaces read today:

```ts
type PublishedPost = {
  id: string;                     // slug from the file path; may include subdirs
  filePath: string;               // for verbatim `.md`/`.mdx` publication
  sourceFormat: '.md' | '.mdx';   // the extension is a claim about the bytes
  body: string;                   // raw Markdown/MDX body, bytes preserved
  title: string;                  // required, non-blank
  description: string;            // required, non-blank — authored, not truncated
  pubDate: Date;                  // required
  updatedDate?: Date;             // optional
  tags: string[];                 // defaults to []
  draft: boolean;                 // defaults false
  placeholder: boolean;           // defaults false
  heroImage?: ImageAsset;         // optional; if set, heroAlt is required
  heroAlt?: string;
};
// Astro's resolved image, from the content schema's image() helper — not a new
// manifold type. Carries the intrinsic width/height the layout reserves space with.
type ImageAsset = import('astro').ImageMetadata;
type PublishedCollection = PublishedPost[];   // newest-first; draft:true filtered per surface (below)
```

Manifold owns this type and its invariants; the project owns the values and may
add optional fields its own templates read. `id`, `filePath`, `sourceFormat`, and
`body` are load-bearing for the raw-source and machine surfaces, so the contract
names them here rather than leaving later modules to rediscover them.

**How an entry becomes one — the normalisation seam.** A framework hands the
project *its* model: Astro's `CollectionEntry` nests the frontmatter under `data`
and carries a `render()` only Astro can call. `normalizePost` flattens that into
the `PublishedPost` above, and it is what keeps templates replaceable — a layout
written against `CollectionEntry` is a layout only Astro can drive, whatever the
manifold underneath it looks like.

```ts
// The subset of a collection entry manifold reads, described structurally.
// `astro:content` is a virtual module that exists only inside a project build,
// so manifold names the shape instead of importing it; a real
// `CollectionEntry<'posts'>` satisfies this.
type PostFrontmatter = Omit<PublishedPost, 'id' | 'filePath' | 'sourceFormat' | 'body'>;
type PostEntry = { id: string; filePath?: string; body?: string; data: PostFrontmatter };

// Generic in the entry, so a project's own frontmatter stays type-visible to
// that project's templates instead of being erased by the return type.
function normalizePost<E extends PostEntry>(entry: E): PublishedPost & Omit<E['data'], keyof PublishedPost>;
```

Rules: `filePath` is **required** on the flat post, so an entry without one is
refused here with the same error the source surfaces raise — a post whose source
cannot be published verbatim is not publishable on this contract. An absent
`body` normalises to `''`, because an entry may legitimately carry none.

**The extension boundary.** The consumer's right to add frontmatter (stated
above) meets, here, the four fields manifold does not read but *derives*: `id`
and `filePath` from the entry, `sourceFormat` from the file's extension, and
`body` from its bytes. Those four are **reserved**. Everything else a project
declares travels through to the flat post and stays type-visible to that
project's templates.

A frontmatter field named after a reserved one is refused by name, and the
refusal is the point rather than a convenience: it would be a second answer to a
question the file already settles — a frontmatter `body` would stand in for the
post's actual source, which the raw `.md` endpoint publishes verbatim from disk —
and manifold cannot know which answer the author meant. Silently preferring
either one serves bytes somebody did not choose, so `normalizePost` throws and
names the field.

**Where it is called: once, at the route edge.** The composition root is the only
place that holds both models — it keeps the entry for Astro's `render(entry)`,
which is what yields the page body, and passes the normalised post down. That is
framework glue and may know the framework; nothing below it may. So a project's
post layout and post card take a `PublishedPost` and can be rewritten, or
replaced by another project's, without manifold changing.

**`draft` and `placeholder` are two different operations, not one filter.**
`draft: true` is excluded from every generated surface, per surface, in *every*
build — the per-surface filter above. `placeholder: true` is **not** a per-surface
filter: an undrafted placeholder deliberately publishes in ordinary, preview, and
staging builds (it is a rendering fixture there) and is rejected **only by the
release gate** on a release branch (The launch gate).
The extraction must keep these separate; collapsing placeholder into the
per-surface filter would change what ordinary and preview builds emit.

**Newest-first order is a core invariant, owned once.** The index, feed,
`llms.txt`, and `llms-full.txt` all emit posts in descending `pubDate` today, and
that order is observable bytes the migration-equivalence contract holds fixed. So
`PublishedCollection` is guaranteed **newest-first by the core** (normalised
publication policy),
and every renderer inherits that order rather than re-sorting independently — one
owner, so the four surfaces cannot drift. The `…/content` subpath and the
`src/content.config.ts` classification carry the same owner.

### Documents and the publication catalog

The exported names and their examples are in the
[API reference](reference/documents.md); this section is the contract and its
reasons.

**Why a second model.** A post is dated, lives at `/posts/<id>/`, and is
ordered newest first. A project site also publishes evergreen guides, manual
chapters and examples, which are none of those things. Forcing them through
`PublishedPost` would mean a fabricated `pubDate` (a false claim on every
surface that prints it) and a `/posts/` URL the consumer did not choose. So the
document model sits **beside** the post model, on the same `…/content` subpath.
It does not replace it, and `PublishedPost`, `postSchema`, `normalizePost`,
`newestFirst`, `sourceHref` and every surface byte are unchanged. That keeps
this an **additive** change in the [three-class table](#versioning-and-compatibility):
new exports, nothing a conforming consumer must adapt to.

**The document.** `PublishedDocument` carries `collection`, `id`, an optional
`filePath`, `sourceFormat`, the raw `body`, a non-blank `title` and
`description`, an optional `updatedDate`, and a declared `draft` boolean. It has
**no publication date**, and manifold never invents one. `documentSchema()` is
the frontmatter schema; `normalizeDocument(collection, entry)` flattens an entry
and re-checks the frontmatter invariants, because a document can be built in
code without passing through a collection schema.

- **Identity is `(collection, id)`.** `guides/install` and `manual/install` are
  two documents. A collection name is one token (`[A-Za-z0-9][A-Za-z0-9._-]*`),
  so the pair cannot be spelled two ways.
- **Reserved fields.** `collection`, `id`, `filePath`, `sourceFormat` and `body`
  are derived, not read (`DOCUMENT_RESERVED_FIELDS`). A consumer extension field
  with one of those names is refused by name, for the reason the post model's
  [extension boundary](#published-content) gives: two answers to one question,
  and no way to know which one the author meant. Every other extension field
  travels through and stays typed.
- **A file is optional.** A document from a non-file loader states its
  `sourceFormat`. When there is a file, its extension is the format, and a
  stated format that disagrees is refused.
- **A manual is an ordered collection.** **An example** is a document that
  references static resources (its downloads). Neither needs its own type.

**The catalog.** `buildDocumentCatalog` admits every collection and resource of
a site at once, because the invariants below are claims about the whole site,
not about one document. It throws one error that lists every problem, not only
the first.

**URLs are the consumer's, validated here.** The consumer passes `resolvePath`,
which returns a site-root-relative path for each document. Manifold never builds
a document URL itself. It validates each path against the configured site
origin:

- **`site` is a bare origin; a path prefix is `base`.** `site` must be a bare
  `http(s)` origin, and a site with a path is still refused — the error now
  points at `base` instead. A site served under a prefix such as `/my-site`
  states it in the separate, optional `base` setting. Every path below stays
  site-root-relative and **prefix-free**. See [The site prefix](#the-site-prefix)
  for the decision, and for the reversal of the earlier deferral this bullet
  used to state.
- **Refused:** a path that does not start with exactly one `/` (absolute,
  relative and protocol-relative paths); any `?` or `#`; any Unicode whitespace
  (JavaScript `\s`, so `U+00A0` and `U+2028` as well as space and tab), any
  control character (`\p{Cc}`, C0 and C1) and any backslash — **literal or
  percent-encoded**, so `/a%20b/` is refused exactly like `/a b/`; an empty
  segment; a `.` or `..` segment, literal or percent-encoded; a percent-encoded
  `/`, `?` or `#`; a path whose canonical spelling does not resolve to itself
  on the site origin. One policy for both spellings is the point: an escape must
  not admit what the literal form is refused for.
- **Canonical spelling.** Each segment is percent-decoded and re-encoded with
  `encodeURIComponent`. The trailing slash is the consumer's choice and is
  kept, because it follows the consumer's Astro `trailingSlash` setting.
- **Collision key.** Collisions are compared on the decoded path,
  NFC-normalized, lower-cased, with any trailing slash removed. Trailing slash
  is dropped because `/a` and `/a/` are one page under Astro's directory build
  format. Escapes are decoded because `/%41/` and `/A/` name one file. Case and
  Unicode normalization are folded because a build on a case-insensitive or
  normalization-insensitive file system writes the two pages to one file and
  silently keeps the last. This is deliberately stricter than RFC 3986
  equivalence: a false collision costs a rename, a missed one costs a page.

Page paths, source paths, local resource paths and reserved paths share one path
space and one key. A duplicate key is refused **across collections and kinds,
drafts included** — a draft claims its path now so that the collision is found
before the draft publishes, not after.

**A page also claims the files a build writes for it.** A page URL is not its
output file. Astro writes the page `/a/` to `a/index.html` under its default
`directory` build format, to `a.html` under `file`, and picks one of the two by
the trailing slash under `preserve`. So a page at `/a/` and a local resource at
`/a/index.html` have different URL keys and one output file, and Astro 7.3.2
builds them with exit status 0, skips the page, and serves the resource
(verified under
Astro 7.4.1). Each page therefore
also claims `<key>/index.html` and `<key>.html`, and the root page claims
`/index.html`. That covers all three build formats conservatively: the cost of
the extra claim is a rename, the cost of a missed one is a silently replaced
page. A reserved path is claimed the same way, because the catalog cannot know
whether it names a page or a file. A source or a local resource is an exact file
and may not end in `/`.

**Posts and documents share one site (reviewer note N1).** The post collection
is not in the catalog, but it serves `/posts/<id>/` and `sourceHref(post)`. The
decision: **catalog admission accepts an optional `reservedPaths` set**, and the
consumer passes the paths its posts and machine surfaces already serve. A
document, source or local resource that lands on one is refused at admission.
The rejected alternative was to leave cross-namespace collisions to the
consumer's built-output inventory check. It loses on two counts.
The collision key is defined here, so a later check would have to re-implement
it or import it, which is a second place for the rule to drift. And an output
inventory sees the collision only after the build wrote one file over the other,
which is the failure the key exists to prevent. The inventory check still
proves the *emitted* files match the catalog; it does not own this rule.

**Static resources are modelled separately.** A `StaticResource` is identity,
location and media type, with an optional title. It has no body and no date.
Manifold never ingests, fetches or copies one.

- `local` — a file the consumer's build emits at a site-root-relative `path`.
  It is in the path space and takes part in collision checks.
- `external` — an absolute `https:` URL on another origin, with no credentials.
  It is a **link only**: never fetched, never bundled, never checked for
  availability. An "external" URL on the site's own origin is refused; it is a
  local file and must be declared as one, or no check can see it.

A document references resources by id (`resolveResources`); a reference to an
id that was not admitted is refused.

**Raw-source publication is an explicit capability.** The consumer grants it
per document with `resolveSource`, which returns the endpoint path and the
verbatim bytes. The path's extension must equal the document's `sourceFormat`,
for the reason [`sourceExtension`](#published-content) gives: the extension is a
claim about the bytes. Bytes that are not a string are refused, because a source
the consumer cannot read cannot be served. A document without a granted source
still renders as HTML; `documentSource` throws for it, naming the document. No
source path is ever guessed, and nothing in this model knows `/posts/`.

**Drafts and order.**

- The catalog **holds drafts**. `draftDocuments` and `findDocument` return them
  with their exact resolved paths, because a validator proves a draft's page
  and source were not emitted by checking those exact paths.
- Published views **exclude drafts**: `publishedDocuments`. Every surface built
  on the catalog applies that view for itself, the same per-surface rule as
  posts.
- **Order is explicit consumer order.** Collections, documents and resources
  keep the order the consumer passed. Nothing is sorted by date, title, id or
  file system. A manual reads in the order its author wrote down.

**The admitted catalog is immutable.** Every node the catalog owns — the
catalog, each collection, each entry, each source and each resource — is
frozen, and the types mark their fields `readonly`. Each document is a shallow
snapshot taken at admission: changing the caller's object afterwards does not
reach the catalog. The invariants above are therefore properties of the catalog
for its whole lifetime, not only at construction. Values nested inside a
consumer's extension field (an array, a `Date`) remain the caller's and are not
frozen; manifold reads none of them.

**Out of scope here.** Filesystem loaders, a CMS, search, versioned
documentation and deployment. The engine stays I/O-free. (Subpath hosting was
on this list until the [site prefix](#the-site-prefix) decision.)

### The site prefix

A consumer can deploy at
a domain root (`/`) or under a path prefix such as `/my-site`.

**Design rationale.** Subpath hosting is supported without complicating
internal path rules: every publication path stays prefix-free inside the
catalog, and the prefix is applied once at the output boundary.

**The setting.** `base` is one optional setting, separate from `site`, on the
site input shapes: `DocumentCatalogInput`, the surfaces' `PublishingSite` and
the metadata `SiteIdentity`. Absent means `/`. It is the manifold counterpart
of Astro's own `site`/`base` pair, and keeps the same split: `site` stays a
bare origin. A consumer's `astro.config.mjs` derives Astro's `site` and `base`
and manifold's from one object, so they cannot drift. (`DocumentSiteIdentity`
reads no URL — the document's canonical URL is the page's own — so it carries
no `base`.)

**Normalisation.** `normalizeBase(base?)`, on the `…/content` subpath, returns
the canonical prefix. Absent, `''` and `/` are `/`. Any other prefix has no
trailing slash: `/my-site`, `/my-site/` and `/my-site//` are all `/my-site`,
because they are one prefix to a host and to Astro. A prefix is otherwise a
path, so it is held to the [path rules](#documents-and-the-publication-catalog)
and spelled the same way: a missing leading `/`, a protocol-relative `//`, a
query or fragment, whitespace, a control character or a backslash (literal or
percent-encoded), an empty or dot segment, a percent-encoded separator, and a
spelling that does not resolve to itself are refused, naming the input. Each
segment is percent-decoded and re-encoded one way, so `/caf%c3%a9/` is
`/caf%C3%A9`. In `buildDocumentCatalog` a refused `base` is one more problem in
the single error that lists every problem.

**Refinement: a prefix
holding a percent-escape is refused.** The paragraph above accepts
every prefix the engine can join correctly, including `/caf%C3%A9`. That
reasoning holds for the engine: `joinBase` keeps such a prefix on the site. But
the fixtures showed
that Astro 7.3.2, the only supported framework, cannot serve one:

- a literal `%` (`/a%25b`): the encoded `base` breaks dynamic routes
  (`NoMatchingStaticPathFound`), and the decoded `base` makes Vite throw
  "malformed";
- a non-ASCII segment (`/caf%C3%A9`): the encoded `base` breaks routes; the
  decoded one builds, but image URLs carry the prefix twice, the images land
  under `dist/café/`, and no sitemap is emitted;
- any other escape (`/a%24b`, the canonical `/a$b`; `/a%26b`): the build
  succeeds, but image `src` and `srcset` escape the `%` again
  (`/a%2524b/_astro/…`), outside the prefix.

So `normalizeBase`, and with it `joinBase` and the catalog's `base`, refuses a
prefix whose **canonical** spelling holds `%`, after every refusal above. One
rule covers all three cases, because the canonical spelling percent-encodes a
literal `%`, every non-ASCII character and every reserved character (`$`, `&`,
`+`, `,`, `;`, `=`, `@`, `:` …). The message names the input and the canonical
form, states the Astro limitation (naming the current peer, 7.4.1), and suggests an
unescaped ASCII spelling: `base "/café" holds a percent-escape (canonical form
"/caf%C3%A9"); Astro 7.4.1 cannot serve a prefix that holds a percent-escape, …`. Accepted
unchanged: the root, and prefixes of unreserved ASCII (`A–Z a–z 0–9 - . _ ~`)
and of the characters the canonical spelling leaves literal (`! * ' ( )`),
including an escape of one of them (`/%41` is `/A`, `/k%2A` is `/k*`). A
malformed escape (`/a%b`) has no canonical form and keeps its earlier message;
so does every other refusal. Publication paths are not prefixes and may still
hold escapes. The fixtures' own `astroBase` guards stay, now behind the
engine's refusal. `base` was unreleased when this landed (0.2.2 has none), so
the release that introduces it does so with this rule and no released input is
newly refused. That release is additive, a `z` release under the
[three-class table](#versioning-and-compatibility); this paragraph first named
it `0.3.0`, a `y` number the table reserves for incompatible changes before
`1.0.0`.

*Revisit trigger:* an Astro release (a peer move) whose routes and image
pipeline serve an escaped `base` exactly once. Proof: build a fixture under
`/a%24b` and `/caf%C3%A9` and pass the prefix scan. Then lift the refusal
in a minor release; accepting a refused input is compatible. Owner of the
check: the manifold planner, at the next Astro peer move.

*Checked at the 7.3.2 → 7.4.1 peer move*: the trigger did not
fire, and the refusal stays. `examples/project-site` was built from the packed
tarball with the engine's refusal and the fixture guard removed, under both
versions. Under each, `/a%24b` and `/a%26b` build but fail the prefix scan
(URLs re-escaped to `/a%2524b/…`), the encoded `/caf%C3%A9` and `/a%25b` stop
with `NoMatchingStaticPathFound`, the decoded `/café` joins the prefix twice in
the image pipeline and stops with `ENOENT` on `dist/café/_astro/…`, and the
decoded `/a%b` is refused by Vite as malformed.

A prefix that looks like a catalog path, such as `/posts`, is **allowed**:
catalog paths are relative to the prefix, so `/posts` + `/posts/hello/` is
`/posts/posts/hello/`, and the two cannot collide.

**Paths are prefix-free; URLs carry the prefix.** The consumer's
`resolvePath`, `resolveSource`, local resource paths and reserved paths stay
site-root-relative and prefix-free, exactly as at the domain root, and the
catalog validates and keys them without reference to the prefix. The admitted
catalog records the canonical prefix as `base` beside `origin`; with no `base`
it is the earlier catalog plus `base: '/'`. The prefix is applied only where an
absolute URL or a rendered href is produced, by `joinBase(base, path)` on the
`…/content` subpath: `joinBase('/my-site', '/posts/x/')` is
`/my-site/posts/x/`, and `joinBase('/', path)` is `path` for every path the
catalog admits, which is why root-prefix output stays byte-identical. The
helper normalises the prefix it is given and requires a path that starts with
exactly one `/` and holds no whitespace, control character or backslash — a
browser reads `\` as `/` and drops tabs and newlines, so `/\host` would
otherwise resolve off the site at the root prefix. It does not otherwise
re-validate the path, so a template may join a `#section` link. It is the one join every engine surface and every
consumer template uses, rather than depth-relative arithmetic that differs per
page.

An `external` resource on the site's own origin is still refused under a
prefix, even when its path lies outside the prefix: the refusal is the
conservative reading, and relaxing it later would be additive.

**Delivery is unchanged.** Astro 7.4.1, like 7.3.2 before it, writes `dist/`
without a prefix directory; the prefix enters only the URLs Astro hands to pages and to
`@astrojs/sitemap`. The [delivery contract](#delivery-and-the-static-artifact)
is therefore still a `dist/` and a server config. The host mounts `dist/` at
the prefix and owns the redirect from the bare prefix (`/my-site`) to
`/my-site/`; the build never emits one.

**Proven over real builds**.
`check:consumers` and `check:project-site` build each fixture at the root and
at `/kestrel`, and check that the prefixed `dist/` holds no prefix directory
and the same files as the root one, and that every same-origin URL in its
pages, stylesheets and machine surfaces stays under the prefix. The harness
found one qualification: a hashed build asset under `_astro/` can take a
different name, because its bytes or its hash carry the prefix (a stylesheet
names its fonts by prefixed URL; Astro's image transform hash covers `base`).
The comparison matches such an asset by its name without the hash. So a
prefixed `dist/` is built for its prefix, not the root `dist/` mounted
elsewhere, as the deferred relocatable build in
the prefix contract already assumes.

**Compatibility.** Additive in the
[three-class table](#versioning-and-compatibility): a refused input (a prefix)
becomes expressible, an optional input field and an output field are added,
and two exports are added. No exact peer moves. That refusal narrows only
inputs no release accepted, so the prefix still ships as one compatible
introduction.

### Relative and prefixed links

It
extends [reference integrity](#document-navigation-and-reference-integrity) to
the [site prefix](#the-site-prefix) and to document-relative links, and changes
nothing at the domain root except that a document-relative link with a source
page is now resolved.

**Why.** Internal pages may link relatively: that is the owner's requirement,
locked in the prefix contract. Two prefix failures are otherwise silent. Astro leaves an href
exactly as written, so an author's `/posts/x/` on a site hosted at `/my-site`
ships a link that leaves the site. And an absolute
`https://x.dev/my-site/posts/x/` must be looked up in a `dist/` that holds no
prefix directory.

**The source page, `from`.** `StructuredReference` gains an optional
`from?: DocumentIdentity | { readonly path: string }`: the page the reference is
written on. A document identity stands for that catalog entry's page path; a
`path` is a site-root-relative, **prefix-free** page path, such as `'/'` for a
landing page that is not a catalog document, held to the catalog's own
[path rules](#documents-and-the-publication-catalog). Either is resolved at its
prefixed URL. `source` stays an opaque diagnostic label and is never parsed.
The verify module mirrors the catalog's path check rather than importing it,
because verification imports no core module at runtime
([dependency direction](#dependency-direction)).

- **A given `from` is always validated**, whatever the target: an unknown
  document, a draft, a non-string identity or a malformed path is a finding on
  that reference. A caller that names the wrong page is never silent, even when
  that reference's href happened not to need it.
- **A relative href without `from` is a finding**: it "needs a source page".
  Site-root and absolute hrefs, and `document` and `resource` targets, do not
  read `from`, so every caller that passes none behaves as before.

**Three link forms, one rule each.** After the form's own checks every local
link is the same thing: a path that must lie **inside the prefix** — equal to
it, or under it followed by `/` — and is then stripped of the prefix and checked
exactly as a site-root link was before (page, output file, source, resource,
inventory, fragment). The inventory stays prefix-free, because `dist/` is. A
local link outside the prefix is a finding, "names a path outside the site
prefix", because a browser would leave the site. At the root prefix every path
is inside it.

| Form | Written as | Resolved by |
|---|---|---|
| **Site-root-relative** | `/my-site/posts/x/` — the [one canonical rule](#document-navigation-and-reference-integrity) | `new URL(href, site)` |
| **Absolute** | `https://x.dev/my-site/posts/x/` — the same canonical rule; the origin decides local or external | `new URL(href)`; another origin is syntax-checked only, as before |
| **Document-relative** | `other/`, `../other/`, `./file.pdf`, `#fragment` | `new URL(href, <from page's prefixed URL>)` |

- **A prefix is matched by segment, case and spelling included.**
  `/my-site-old/` is outside `/my-site`. The bare prefix `/my-site` names the
  root page; the redirect to `/my-site/` is the host's
  ([The site prefix](#the-site-prefix)).
- **A relative href is judged as written, then after resolution.** The WHATWG
  parser silently normalises a backslash and whitespace and reads `%2e%2e` as
  `..`, so the written href is checked first: no whitespace, control character,
  backslash or query, and each path segment and the fragment spelled exactly as
  the parser serializes it. `./` and `../` are intended in a relative href and
  are resolved, not refused. After resolution the resolved path is held to the
  local rule (no percent-encoded separator, a well-formed escape). Every finding
  shows the written href and the resolved path:
  `link "../../../outside/" (resolved to "/outside/") names a path outside the
  site prefix "/my-site"`.
- **A fragment-only href** (`#steps`) resolves to the `from` page itself, so its
  fragment is checked against that page's rendered ids.
- **A climb past the root clamps there**, as in a browser. At the root prefix
  that lands on the site; under a prefix, a climb above it is the outside-prefix
  finding.
- **An href that starts with whitespace or a control character** keeps its
  earlier finding, "neither site-root-relative nor an absolute https: URL": the
  parser strips the character, so the form a reader sees is not the form a
  browser reads.
- **An href that starts with a scheme** (`https:`, `mailto:`, `x:`) is never
  document-relative, even when the parser refuses it alone: the URL standard
  reads a scheme as absolute. So `https://%` and `https:#x` keep their
  absolute-URL findings rather than resolving against the source page
  (classifying by "does `new URL(href)`
  succeed" crashes on the first and accepts the second).

**The reversal, recorded.** The reference-integrity rule refused page-relative
hrefs because "structured references carry no page context, so page-relative
forms have no single meaning to resolve." That reasoning was right: the
review found the same gap. `from` supplies the missing
context, so a relative href with `from` has one meaning, and is resolved. One
without `from` still has none, and is still refused. The canonical-spelling
rule is kept and extended: it now applies to the written relative href as well.

**Coverage is unchanged.** These are structured references a consumer passes
in. Prose links are still not crawled; the fixture forwards its `related:` entries with
`from: entry.document` and its landing links with `from: { path: '/' }`.

**Version class: additive.** One optional field on an exported type. No
conforming build changes verdict: at the root, every reference that passed
still passes, and every refused one is still refused (a relative href without
`from` with a new message). Prefix findings apply only under a `base`, which no
earlier release could set.

### Surface and metadata URLs under a prefix

Every
absolute URL the engine emits is **origin, then prefix, then path**: the bare
origin of `site`, the canonical prefix `normalizeBase(base)`, and the
prefix-free, site-root-relative path. The engine joins them in one place — a
path goes through `joinBase` and is then resolved against the bare origin. It
never resolves `/x` against a prefixed home URL, because a path that starts
with `/` replaces the whole of the base URL's path and the prefix silently
falls away.

**Root-prefix bytes are unchanged by construction.** At the root prefix the
path is used exactly as given, without calling `joinBase` at all, so no input
that published under 0.2.2 can now be refused or respelled.
`legacy-surfaces.test.mjs` holds the 0.2.2 bytes, and a `base` of `/` or `''`
emits the same bytes as no `base`.

What carries the prefix, per surface:

| Surface | URLs that carry the prefix |
|---|---|
| `llms.txt`, `llms-full.txt` (posts and documents) | every post, document, raw-source and local-resource URL, and the cross-reference between the two files |
| `robots.txt` | the `Sitemap:` URL, and `Allow:`, which names the prefix's root (`/kestrel/`) rather than `/`. `Allow:` holds a robots pattern, not a path, so a literal `*` in the prefix is written `%2A` ([RFC 9309, section 2.2.3](https://www.rfc-editor.org/rfc/rfc9309.html#section-2.2.3)). Unescaped, it would be a wildcard that reaches paths outside the prefix |
| The feed | the channel `<link>`, each item's `<link>` and `<guid>`, and the base every relative URL in an item resolves against |
| Profile JSON-LD | `Person.url`, which is the site's home: origin plus prefix |

What does **not** change:

- **The feed resolves a post's URLs as a browser on the post's page would.**
  The base is the post's prefixed URL, so a document-relative `../other/` stays
  under the prefix and a fragment stays on the post. A site-root `/x/` is
  taken as written. Content written for a prefixed site writes the prefix into
  a site-root link, and link verification reports one that omits it as
  outside the prefix (see [Relative and prefixed links](#relative-and-prefixed-links)).
  The feed does not repair the link. That would publish a link the page does
  not have and hide the broken one.
- **The same-origin fetch rule compares origins, not prefixes.** A fetch from
  elsewhere on the site's own origin is not a third-party request, so the rule
  is unchanged.
- **Page URLs stay the consumer's.** `canonical`, `og:url` and the JSON-LD
  `url` of a page are `page.url`, which the consumer supplies. Astro's
  `Astro.url` already carries the prefix at build time. Manifold builds no
  page URL, so it adds no rule here.
- **Caller-declared identity URLs keep their declared meaning.** An
  organization's `url`, `logo` and `sameAs`, and the site's `sameAs`, are
  absolute URLs the caller wrote. They are not prefixed.
- **`robots.txt` is advisory under a prefix.** A crawler reads only the
  origin's `/robots.txt`, and the host mounts `dist/` at the prefix. So the
  generated file takes effect only where the host serves or merges it at the
  origin root. It claims only the prefix, so a merge publishes no rule about
  paths this site does not own.

**The site and the catalog agree on the prefix.** The document surfaces
already refuse a `site` whose origin is not the catalog's. They now refuse a
`site` whose `base` is not the catalog's `base`, compared canonically (an
absent `base` is `/`), with a message that names both values. A `site.base`
that `normalizeBase` refuses stops every surface and the profile builder,
naming the input.

**Compatibility.** Additive: at the root prefix every output is byte-identical,
and every change is in behaviour that a prefix selects.

### Document navigation and reference integrity

It
consumes the [catalog above](#documents-and-the-publication-catalog) and
redefines none of it. The exported names and their examples are in the
[API reference](reference/navigation.md); this section is the contract and its
reasons.

**What it is for.** A consumer renders its own sidebar, breadcrumbs,
previous/next controls and table of contents from package data, and diagnoses
broken structured references, without copying publishing logic. Manifold
returns data. It emits no HTML, reads no file and fetches no URL; styling,
collapse behaviour and markup stay with the consumer's layouts, which is what
lets two layouts render one navigation unchanged.

**The tree is explicit and consumer-ordered.** The consumer writes the
navigation tree; manifold never derives one from collections, ids, titles or
the file system, for the reason catalog order is the consumer's: a manual reads
in the order its author wrote down. A node is one of three kinds — a labelled
`group`, a `document` reference by `(collection, id)`, or a `resource` reference
by admitted id. **There is no free-form link node.** Every target is something
the catalog admitted, so every target can be checked; a free-form `href` in the
tree would be the one leaf no check can reach.

`buildNavigation(catalog, tree)` is the tree's admission gate, in the catalog's
style: it collects every problem and throws one error. It refuses unknown
documents and resources, drafts, a document placed twice, a cycle (a group
object inside its own subtree, which a recursive walk would otherwise never
leave), blank labels and malformed nodes.

- **One place per document, per tree.** A document placed twice would have two
  breadcrumb chains, and a page can show only one. A consumer with several
  trees builds one navigation per tree; each answers for itself.
- **Unlisted is legal.** A published document need not be in any tree. It has
  no previous/next and its breadcrumb chain is itself. Requiring every document
  to be listed would make an orphan page — a landing page, a changelog — a
  build failure for no reader's benefit.
- **Drafts are never placed.** A tree that links a draft links a page the build
  does not emit.
- **Previous/next is depth-first declared order across groups, documents
  only.** A download or an external link sitting between two chapters is not
  the next chapter, so resources never become adjacent.

The navigation module is internal and ships on the existing `…/content`
subpath. **No subpath is added**, so the exports map, the archive contents check
and the five-subpath table are unchanged. The module imports only *types*
from `content.ts`, so the re-export adds no runtime import cycle.

**The table of contents consumes Astro's headings; it never slugs Markdown.**
`render(entry)` returns `headings: MarkdownHeading[]` (`depth`, `slug`, `text`),
and `slug` is the id Astro wrote into the page. A second slug algorithm in
manifold would be a second answer to "what is this heading's id", and the first
heading whose punctuation the two disagreed on would be a dead fragment. So
`tableOfContents` takes those headings, preserves ids and order, keeps the
consumer's chosen depth range (default 1–6, so nothing is dropped unless asked),
and nests each heading under the nearest earlier shallower one, so a skipped
level neither drops nor reparents a heading. A **duplicate id is refused
page-wide, whatever the range**, because a fragment reaches only the first
element with that id.

**Reference integrity lives in `/verify` and returns `Finding[]`.** It follows
that division's rule: return findings, never report them, and derive them from
data the caller already has. The caller supplies an **inventory** of the files
its build emitted; manifold never walks `dist/`.

- **`/verify` imports only the catalog's and the navigation's types.** The
  [dependency direction](#dependency-direction) says verification imports no
  core module to shortcut a check. A type import is erased at build time, so it
  adds no value edge: the checks take the catalog and the navigation as data.
- **Inventory comparison is exact.** Catalog paths are percent-decoded, because
  a build writes the decoded name, and both sides are NFC-normalized, because
  some file systems report decomposed names. Case is not folded: a page must be
  at the path the catalog links to. A page is present when either file a build
  may write it to is present (`<path>/index.html` or `<path>.html`; the root's
  `index.html`), which is the same three-format rule the catalog claims at
  admission.
- **Draft absence uses exact resolved paths.** The slug-substring approach of
  the post checker would mistake a published `/manual/secret-sauce/` for a
  draft `secret`. The catalog holds each draft's exact page and source paths,
  so `draftOutputsAbsent` checks exactly those files. Admission already refused
  every other catalog path with the same collision key, so none of those files
  can belong to anything the catalog knows. The existing `draftFileEmitted` and
  `draftLeaks` are unchanged.
- **This is not the N1 collision rule.** Post/document collisions are refused
  at catalog admission through `reservedPaths`, with the catalog's collision
  key, as recorded above. The inventory checks prove the *emitted* files match
  the catalog. They do not re-implement or own the key.
- **Structured references.** A reference names its `source` (which becomes the
  finding's `where`) and a target: a catalog `document` with an optional
  `fragment`, an admitted `resource`, or an `href` the consumer keeps in data.
  The navigation tree is checked through the same function, so there is one
  rule set, not two. A document target must be published and emitted; a
  fragment is checked against the page's rendered ids **when the caller
  supplies them**, and is otherwise not guessed at. A local `href` is resolved
  to the catalog page, source or resource it names, or else to an emitted file.
- **A link to a page path and a link to an output file are different claims.**
  A page path (`/a/`) is satisfied by either output format, because the build
  format is the consumer's and the catalog cannot know it. A link that names
  one output file (`/a/index.html`, `/a.html`) is satisfied only by that file:
  the catalog's conservative claim of both aliases at admission prevents
  collisions, but no server redirects one format to the other, so accepting the
  other file would pass a dead link.
- **One rule decides what an `href` is: canonical WHATWG form, then origin.**
  A structured `href` must be an absolute `http(s)` URL or a site-root-relative
  path (or a document-relative href resolved against its `from`
  page: see [Relative and prefixed links](#relative-and-prefixed-links)),
  written **exactly** as the WHATWG URL parser serializes it:
  `new URL(href).href === href` for an absolute URL (which may omit its root
  `/`, so `https://example.dev` stands for `https://example.dev/`), and
  `new URL(href, site).href === site + href` for a path. Anything else is
  refused, and the finding names the spelling the parser reads. The parsed
  origin alone then decides local or external. A local href additionally
  carries no query (not even an empty `?`), and no escape of `/`, `?`, `#`,
  whitespace, a control character or a backslash, which is the catalog's own
  path rule. The rule is reproducible with nothing but a browser's `URL`.

  This rule replaces a series of ad-hoc spelling guards. Backslash spellings
  such as `https://site\manual\secret\` and single-slash schemes such as
  `https:/manual/secret/` are interpreted differently by naive string checks
  than by a browser's `URL` parser. Requiring the canonical serialization
  closes the whole class: the checker and a browser cannot disagree about a
  target when the written text already equals what the browser computes.
  Rejected: resolving every href against the site and checking the result.
  Structured references carry no page context, so page-relative forms
  (`x/`, `https:x`) have no single meaning to resolve. A canonical-only rule
  refuses those forms instead of guessing at them. (Reversed in part: a
  reference may now name its page in `from`, and a document-relative href with
  one is resolved; `https:x` and a relative href without `from` are still
  refused. See [Relative and prefixed links](#relative-and-prefixed-links).) The awkward spellings are
  one test table: backslashes, `https:/x`, `https:x`, `https:///x`, host case,
  a default `:443`, userinfo, escaped dots, an IDN host (write the punycode), and
  surrounding whitespace.
- **Identities are never coerced.** A navigation node or reference whose
  `collection` or `id` is not a string is refused rather than stringified: a
  missing id coerced to `"undefined"` would silently link a real document of
  that name, and a JavaScript caller has no type checker to stop it. Lookups
  key on the exact `(collection, id)` pair, never the slash-joined spelling,
  because ids may nest: `(guides/chapter, install)` is not
  `(guides, chapter/install)`.
- **External `https:` links are syntax-checked only** — canonical, `https:`,
  no credentials — and never fetched. Availability depends on another
  site at another time; a check that fetches is a flaky build, and the catalog
  already declares external resources a link only.

**Coverage is bounded, and the documentation must say so.** In this milestone
the checks cover the navigation tree, structured references the consumer passes
in, and every catalog output. They do not crawl links embedded in prose, check
external link rot, or look inside a consumer's custom components. The manuals
must not describe this as a full link checker; full prose-link crawling is
deferred work.

**Version class: additive.** New exports on `…/content` and `…/verify`, no
existing signature or output changed, no peer or subpath change.

### Document discovery and machine surfaces

It
reads the catalog of [Documents and the publication catalog](#documents-and-the-publication-catalog)
and changes none of its types. The exported names and their examples are in the
[API reference](reference/document-surfaces.md); this section is the contract
and its reasons.

**Additive, by construction.** Every post API on `…/metadata` and `…/surfaces`
keeps its signature and its output bytes for identical inputs:
`buildDiscovery`, `StructuredDataRequest`, `renderLlmsIndex`, `renderLlmsFull`,
`renderFeed`, `renderRobots` and `renderSource`. The document APIs are new
exports beside them. `test/legacy-surfaces.test.mjs` holds the legacy outputs
byte for byte, as captured from the package before this change.

**Document metadata is a separate builder.** `buildDocumentDiscovery` returns
the same `DiscoveryData` shape as `buildDiscovery`. It is a new function, not a
fourth `StructuredDataRequest` variant, because widening that union breaks a
consumer that switches over it exhaustively. That is a contract change a
conforming consumer must adapt to, which the
[three-class table](#versioning-and-compatibility) calls incompatible. A new
export is additive.

- **The schema type is explicit.** The caller chooses `WebPage` or
  `TechArticle` on every call, and there is no default. Whether a page is a
  technical article is the consumer's claim. `og:type` follows the choice:
  `article` for `TechArticle`, `website` for `WebPage`.
- **No person, no blog post, no publication date.** A document's JSON-LD never
  contains `Person`, `BlogPosting`, `ProfilePage` or `datePublished`. The
  builder does not read `SiteIdentity.author`, `contact` or `sameAs`; its site
  input is `title` and `lang` only, so a project site builds without a personal
  identity. The one date it emits is `dateModified`, and only when the document
  declares `updatedDate`: that is the author's own claim, not a fabricated one.
- **An organization is the only identity, and it is optional.** With
  `organization`, `author` and `publisher` are that `Organization` (`name`,
  and `url`, `logo` and `sameAs` when supplied). Without it, neither property is
  emitted. As for the profile `Person` above, a blank optional value and an
  empty `sameAs` are omitted, never published. A blank name, or a `url`, `logo`
  or `sameAs` entry that is not an absolute `http(s)` URL, is refused: a wrong
  identity claim is worse than none.
- **The canonical is the consumer's.** `canonical` and `og:url` are `page.url`,
  which the consumer resolves from the catalog path. Manifold builds no
  document URL here either.

**The document `llms*.txt` surfaces read the catalog, not a URL rule.**
`renderDocumentLlmsIndex` and `renderDocumentLlmsFull` publish every document at
its catalog path, absolute on the catalog's origin under the catalog's prefix
(see [Surface and metadata URLs under a prefix](#surface-and-metadata-urls-under-a-prefix)),
in catalog order: collections as listed, documents as listed. Nothing is
sorted. Both refuse a `site` whose origin or prefix is not the catalog's,
because the two would disagree about every URL.

- **Drafts are excluded by each surface for itself.** Each renderer takes
  `publishedDocuments(catalog)`, and drops `draft` posts from its `posts`
  input, rather than trusting the caller to have filtered. A collection with
  nothing published is not listed.
- **Raw source is stated per document (reviewer note N5).** The post index
  states one rule for every post: the source is at the page path with `.md` or
  `.mdx` in place of the trailing slash. Documents have no such rule, because
  raw-source publication is a per-document capability. So the document index
  names a `Source:` endpoint only under a document the consumer granted one,
  at exactly the declared path, and states that a document without that line
  has no published source. The post rule is never stated for documents.
- **Resources are listed, never included.** The index lists each resource a
  document references, as a link with its media type. The full text names the
  same links and never carries a resource's content, local or external. Nothing
  is fetched, read or bundled, which keeps the engine I/O-free and keeps binary
  bytes out of a text file.
- **MDX follows the post policy.** Every `.mdx` body in the full text goes
  through `plainMarkdown` with the consumer's registry, the same flattener the
  post full text uses. An unregistered component, an empty text fallback, and a
  fallback whose text did not survive are refused, naming the document. A
  component's meaning is never silently dropped.
- **The licence travels with each file.** Both files state
  `contentLicense.name`, its URL and every `summary` line, as the post files
  do, for the same reason: the files are read away from the site.
- **A link points where the catalog said.** A catalog path may keep `(` and
  `)`, and an external URL may hold an unbalanced `)` or a query such as
  `?a=1&copy;=2`, which a CommonMark parser reads as a character reference.
  Interpolated raw into `[…](…)`, either one parses to a different URL (found
  ). So every document and
  resource link destination backslash-escapes `(`, `)`, `\` and an `&` that
  begins a character reference. The test parses the output and compares each
  destination with the admitted URL. Backslash escapes are used, not
  percent-encoding, because they leave the URL unchanged: `%29` or `%26` would
  be a different URL to the server that receives it. Post lines are unchanged.
- **Collection headings are editorial voice.** A heading is the consumer's
  `collectionTitles[name]`, or else the collection name. Manifold writes no
  heading of its own. A title for an unknown collection, or a blank one, is
  refused.

**Posts and documents in one surface (reviewer note N4).** A site has one
`/llms.txt` and one `/llms-full.txt`. A site with both a post collection and a
catalog composes them through the document renderers' optional `posts` input,
by one fixed rule:

- **Order.** Documents first, grouped by collection in catalog order. Then the
  posts, in the order given (newest first, as the post renderers assume). A
  project site's documentation is its primary content, and a dated stream
  reads naturally after it. The order is fixed, so no consumer can produce a
  file that interleaves the two.
- **Bytes.** Each post line in the index, and each post section in the full
  text, is byte-for-byte what `renderLlmsIndex` and `renderLlmsFull` emit for
  that post. The index adds the post raw-source sentence, scoped to posts, only
  when there is at least one post.
- **URLs and deduplication.** Every URL a composed file publishes — document
  pages, document sources, post pages and post sources — is compared by the
  catalog's collision key. A duplicate is refused, naming both owners; it is
  never deduplicated silently, because dropping either entry would hide content
  the consumer meant to publish. Admission already refuses this when the
  consumer passes its post paths as `reservedPaths` (N1); the surface checks
  again because it cannot know whether the consumer did.

Two alternatives were rejected. Adding an optional catalog field to
`renderLlmsIndex` and `renderLlmsFull` would change post API signatures that
this milestone holds fixed, and their introductions are post-specific, so a
mixed file would need special-casing anyway. Publishing posts and documents in
separate files would break the one-file-per-site convention the fixed
`/llms.txt` path exists for. A site with posts and no catalog keeps calling the
post renderers, and its output does not change.

**Raw-source endpoints use the declared capability.** `renderDocumentSource`
serves the bytes the consumer granted in the catalog, verbatim, through
`renderSource`. The catalog has already proved the endpoint's extension is the
document's `sourceFormat`, so the URL is truthful about the bytes. It throws for
a document with no granted source (`documentSource`), and for a draft: the
catalog holds drafts for validators, and a draft's source is not published.

**What a consumer opts into.** Each surface is a separate route the consumer
chooses to add. `buildDocumentDiscovery` per document page; the document
`llms*.txt` pair once per site; `renderDocumentSource` per granted source;
`renderRobots`, unchanged. The **sitemap remains Astro's integration**
(`@astrojs/sitemap`), configured by the consumer; manifold adds no sitemap API.
**RSS remains opt-in and dated-post-specific**: `renderFeed` is unchanged and
takes posts only, and none of the document APIs requires a feed, a post
collection or a profile page. A feed of undated documents would need a date
the model refuses to invent, which is why RSS generalization is a non-goal.

**Out of scope here.** RSS generalization, theme components, search, and
publication or tagging. The engine stays I/O-free.

### Metadata and discovery

What every page and post exposes so it can be found and cited: the canonical
URL, Open Graph and `twitter:card`, JSON-LD (`BlogPosting` per post, `Person`
for identity), the licensing surfaces, `robots.txt`, and the sitemap.

Manifold owns the **correctness rules** — `og:url` equals the canonical;
`name=` and `property=` are different contracts; dates are ISO 8601 with a real
calendar day and an offset within ±14:00; a post publishes a `BlogPosting` whose
`headline` and dates match the *frontmatter*, not the rendered page; a licence
is stated wherever the writing is read without sight of the others. The project
owns the **values** those rules check (its author, its licence, its posts). The
The metadata contract is stated directly below; consumer-specific editorial
policy stays in each site's own repository.

Minimal shape — a **builder** the layouts call, given the page's identity, a
**project-declared structured-data request**, the post (for a post page), and
`SiteConfig`, returning the discovery record the layout emits:

```ts
type PageIdentity = { url: URL; title: string; description: string };

// The PROJECT declares which structured data a page wants; manifold never
// infers it from a URL (that would import a single site's convention). A
// discriminated union: `post` is required for — and only for — the post variant,
// so an invalid combination (kind:'post' without a post, or a post on 'none')
// does not type-check. `profile` carries NO payload: profile identity has ONE
// source — the SiteConfig identity fields — so manifold derives the whole
// ProfilePage/Person tree from `site` (exact ownership and the optional mapping
// are spelled out below) instead of taking a second identity carrier that could
// disagree with `site`. Only `post` needs a carrier: a post is per-page data
// that SiteConfig does not hold.
type StructuredDataRequest =
  | { kind: 'post'; post: PublishedPost }     // manifold builds BlogPosting from the post
  | { kind: 'profile' }                       // manifold builds ProfilePage + nested Person from `site`
  | { kind: 'none' };                         // no JSON-LD (the index today)

type DiscoveryData = {
  canonical: URL;
  openGraph: { type: 'article' | 'website'; siteName: string; title: string; description: string; url: URL };
  twitterCard: 'summary';
  jsonLd?: unknown;  // present iff the request is 'post' or 'profile'; else omitted
};
function buildDiscovery(input: {
  page: PageIdentity;
  structuredData: StructuredDataRequest;
  site: SiteConfig;
}): DiscoveryData;
```

What this shape settles:

- **The discriminator is project-supplied, not URL-inferred.** Both the About
  page and the index are non-post calls, yet About emits `ProfilePage`+`Person`
  and the index emits no JSON-LD. Manifold cannot tell them apart from the URL
  without hard-coding a single site's path — the core-imports-no-project-value
  ban. So the *caller* passes `structuredData.kind`; manifold then builds
  `BlogPosting` (`post`), `ProfilePage`+`Person` (`profile`), or nothing
  (`none`), for any consumer, without knowing that consumer's page layout.
- **`jsonLd` is optional to match current output, not a new obligation,** and
  `siteName` (`SiteConfig.title`, the emitted `og:site_name`) is now in the
  output rather than silently dropped. Adding a `WebSite` block or JSON-LD to the
  index would change bytes the migration-equivalence contract holds fixed.
- **Profile identity has one source — `SiteConfig` — with an exact tree and a
  defined optional mapping.** The `profile` variant takes no identity carrier: the
  manifold builds the tree `about.astro` emits today, entirely from what
  `buildDiscovery` already receives. Ownership, named so callers cannot re-nest it:
  - `ProfilePage.inLanguage ← site.lang`, and `ProfilePage.url ← the page
    canonical` (the `page.url` input, not a site value);
  - nested `Person.name ← site.author`, `Person.url ← the site's home` (the
    origin, plus `site.base` when the site has a prefix);
  - and, **only when the project supplies them**, `Person.email ← site.contact`
    and `Person.sameAs ← site.sameAs` — the two optional `SiteConfig` fields that
    already exist for exactly this. Absent ⇒ the property is omitted, never
    defaulted or placeholdered.

  The current site supplies neither `contact` nor `sameAs` — a placeholder
  pseudonym publishes no contact claim (Contact and
  identity) — so both are omitted and the
  emitted bytes are unchanged. A consumer that later *sets* `contact`/`sameAs` on
  `SiteConfig` gets exactly `Person.email`/`Person.sameAs` from that one source,
  and takes that byte change deliberately; manifold invents no second carrier
  and no `contact → email` precedence for an implementer to guess. This is why
  `profile` is payload-less while `post` is not: a post is per-page data outside
  `SiteConfig`; a profile is site-level identity already in it.

Manifold owns `buildDiscovery` and the correctness rules over whatever it
emits; the project owns the values that flow in (its author, licence, posts, and
the structured-data request) and the layout that emits the record, and may extend
the metadata only as a deliberate, separately-reviewed byte change — never as a
side effect of extraction.

### Renderers and the component registry

The contract between a project's components and the surfaces that cannot run
them. First the shape of a renderer, then the three pieces of the registry.

A **machine/syndication renderer** is a function from a single input object (the
published collection, `SiteConfig`, and — where the surface needs them — the
component registry and a feed sanitiser extension) to a built surface, possibly
asynchronously:

```ts
type ComponentRegistry = Record<string, {
  htmlFallback: null | ((rendered: string) => string);  // the component's own region, not its props
  textFallback: (props: Record<string, unknown>) => string;
  feedElement: string;
}>;

// Additive sanitiser extension a project supplies for the feed. The type is only
// the CARRIER; manifold validates every entry against the rejection rule below
// before merging it onto the base allow-list. Additions are add-only and inert;
// the no-script / no-handler / no-foreign-origin / no-style boundary is
// non-overridable (an entry that would reopen it is rejected, not merged).
type FeedSanitiserExtension = { tags?: string[]; attributes?: Record<string, string[]> };

// Awaitable: the feed awaits per-post rendering.
type MachineRenderer =
  (input: {
    posts: PublishedCollection;         // newest-first, from the core
    site: SiteConfig;
    registry?: ComponentRegistry;       // only surfaces that carry components
    sanitiserExtension?: FeedSanitiserExtension;  // feed only
    renderBody?: (post: PublishedPost) => Promise<string> | string;  // feed only
  }) => Promise<string | Response> | string | Response;
```

Two shape points this settles:

- **Awaitable result.** The feed renders every post before it can assemble an
  item, so a renderer may return a `Promise`; the sync `string | Response` still
  fits the surfaces that need no async work.
- **Rendering a post is the project's, through `renderBody`.** Astro's `render()`
  lives in a virtual module that exists only inside a project's build, and the
  manifold's own tests run in plain Node — so manifold can never render a body
  itself, and running a project's components is a project capability. The feed
  therefore takes `renderBody`, the route's closure over the Container *it*
  creates, and manifold owns everything that happens to the HTML afterwards.
  The rendered HTML is **not** added to `PublishedPost`: it is a feed artifact,
  not a property of published content. `renderBody` supplies **input, never
  safety** — see the next point.
- **A component's evidence is its own.** `feedElement` is looked for inside the
  component's region *excluding any nested component's region*: a diagram inside
  a figure is the figure's content but the diagram's evidence, and counting it
  for both let a component whose own render was discarded pass on its child's.
- **A replaced component owns what it replaced.** An `htmlFallback` substitutes a
  component's whole region, so components nested inside it are gone by design and
  their own fallbacks do not run; a component the fallback did *not* replace,
  nested or not, still gets its own. The survival accounting is taken from the
  substituted markup so both phases obey that one rule, and what stops a fallback
  erasing itself is a separate requirement: a replacement must carry the marker
  of the component it replaced, or the build fails.
- **The sanitiser extension is a typed input, additive-only, validated by an
  manifold-owned rule.** The extension promise — a consumer extends the base feed
  allow-list without editing manifold code — needs a carrier, and
  `FeedSanitiserExtension` is it. But the *type* admits strings the *policy* must
  reject, so the contract names the rule manifold enforces before merging.
  The reasoning here is the *why* of each guard; *what the boundary guarantees,
  and against whom* — the threat model, the property a published item must never
  violate, the stop condition that lets a review of it end, and the decision to
  keep this extension a capability — is stated once in
  [The feed-sanitiser boundary](#the-feed-sanitiser-boundary).
  **Admitted, only:** an element manifold has classified inert
  (`INERT_EXTENSION_TAGS` — SVG shapes/containers/text and a little inert HTML
  sectioning) or one the base already allows; every other element — anything that
  can execute or fetch, an SVG animation element, a custom element — is refused
  because it is not on that positive list, not because someone remembered to forbid
  it. Attribute *names* are admitted the same positive way — an inert category
  (ARIA/`role`, `data-*`, a CSS presentation attribute, or a vetted structural
  name), with a few known-unsafe names refused ahead of it — so a fetching
  attribute the platform adds later (`attributionsrc` was one) fails closed; and
  their *values* are held to the closed grammar. So an `iframe`+`src` addition
  fails while inert SVG-geometry attributes pass — they are inert,
  same-document presentation. A refused entry is an **error at build time**, naming
  the tag or attribute and why; it is never a silently
  narrower feed.

  **The URL rule is narrowed deliberately.** The invariant above said a
  URL-bearing attribute is rejected when its scheme is not inert or its origin is
  foreign; the implementation rejects every URL-bearing attribute an extension
  asks for, whatever it would contain. The reason is the surface next door: the
  feed absolutises relative URLs over a *fixed* list of places one can be
  (`a[href]`, `img[src]`), so an attribute the extension added but that list does
  not cover would leave a relative URL to be resolved against the reader's own
  page. A same-origin `href` is not dangerous; it is simply broken once it
  travels, which this allow-list also exists to prevent.

  **A name-level list is only half the boundary.** Which attributes may appear is
  the allow-list's question; what they may *say* is a second one, and the SVG
  presentation attributes a consumer legitimately adds — `fill`, `stroke` — are
  inert with a colour in them and a third-party fetch with `url(https://…)` in
  them. So manifold also parses every `url()` reference in every attribute an
  extension adds, on the element it adds it to (on every element only when the
  extension names `*`), and **fails the build** unless it is a same-document
  `#fragment`; quoting and spacing do not change the answer. That includes an
  added attribute that is not CSS: an extension-added `title` reading
  `url(https://…)` fails too. An attribute that only the base allow-list permits
  is not parsed for `url()`, and neither is the same name on an element the
  extension did not name. Executable schemes are left to
  the attributes that can act on one — sanitize-html enforces them on
  `href`/`src`/`cite`, and an extension may add no others — because a
  context-free scan for `data:` rejects `title="Data: details"`.

  **The scope above, corrected
 .** Until this
  correction the paragraph above said manifold parses every `url()` "in every
  attribute of every element", and a sentence below said `url()` "is likewise
  read only in attributes whose value grammar is CSS". Both were wrong, in
  opposite directions, and the code matched neither: it checks exactly the
  `tag/attribute` pairs an extension adds, CSS-valued or not. The first wording
  was too broad because it described where the check *runs* — the sanitiser's
  `transformTags['*']` hook visits every element — rather than which attributes
  it *reads*. The second was too narrow because it gave the `url()` check the
  scope that belongs to the function-name check. The narrower scope of the first
  is safe, not a gap: the base allow-list holds no CSS-valued attribute, and its
  URL-bearing ones have their own guards, so a `url()` in a base `<a title>` is a
  word that nothing fetches. No code changed.

  **The grammar is closed, and a value raises two separate questions.** Naming
  what a value may *not* do enumerates the spellings its author thought of, and
  CSS and SVG keep adding more: the first version listed the attributes believed
  to be CSS-valued and missed `shape-inside`, then listed the functions believed
  to fetch and missed `image-set`. So the rule names what is *allowed* — but only
  one of its two halves needs a list at all:

  - *Can the value name a resource?* Asked of **every** attribute an extension
    adds: `url()` at any nesting, escapes resolved, and only a same-document
    `#fragment` passes. This needs no list and cannot go stale.
  - *Can the value call something?* Asked only where a browser parses the value
    as CSS — the standardised presentation attributes — where every function must
    be on a closed inert set of colour and geometry. `image-set(…)`,
    `element(…)`, and whatever CSS adds next are refused because they are not on
    it.

  Asking the second question everywhere made an `aria-label` reading
  `Response f(t)` an error, which is the checker being wrong about the document
  rather than the document being dangerous. An extension also widens **only the
  element it names**: adding `title` on `<svg>` must not reclassify `<a title>`.
  The base allow-list needs no grammar at all — it holds no CSS-valued
  attribute, and its URL-bearing ones are governed by the sanitiser's scheme
  rules, the absolutising pass, and the same-origin check. Nothing an extension
  adds may name a **custom element** or the `is` hook, because a name a reader's
  own registry has claimed runs that reader's constructor.

  Both checks read **parsed HTML and parsed attribute values**, never substrings.
  That is a rule and not an implementation note: a marker-shaped string inside a
  `title`, a `<pre>` where a `<p>` is required, and a `data-src` shielding the
  `src` after it were three separate defects with one cause: asking a structural
  question with a substring test. The rule is that the checks parse; it is *not*
  that they share the sanitiser's parser instance, which manifold neither
  requires nor can promise (see the dependency policy below). The function-name
  check is likewise asked only of attributes whose value grammar is CSS, because
  in a `title` `f(t)` is a word. The `url()` check is not narrowed that way: it
  reads every attribute an extension adds, CSS-valued or not, because refusing
  prose that happens to contain `url(https://…)` is the safe direction to be
  wrong in.

  **The no-foreign-origin posture is enforced on values, not merely implied by
  omissions.** A published item must make no third-party request, so every
  *fetching* attribute (`img[src]` today) is resolved and required to be
  same-origin — protocol-relative `//host/x` included, since absolutising has
  already turned it into the request a reader would make. A *navigational*
  `a[href]` may point anywhere: a link is followed by a person, and refusing
  outbound citations would make the feed a worse copy of the post rather than a
  safer one.

  **The sanitiser itself is not an input.** Manifold applies it, so a consumer
  cannot pass a weaker one: a boundary a caller can replace is not a boundary,
  and the extension above is the only sanctioned way to widen it. This is the one
  place manifold deliberately takes a runtime dependency rather than accepting
  an injected capability — the opposite of the `renderBody` decision one point
  up, and for the opposite reason.

The `input` object is the maximal shared shape; each renderer reads only the
fields it needs (the feed and `llms-full` use `posts`, `site`, `registry`; the
feed also `sanitiserExtension` and `renderBody`; `llms.txt` uses `posts` + `site`;
`robots.txt` uses `site` plus its project-supplied welcome; a raw-source response
is handed the bytes a route has already read, since reading a file is I/O the
manifold does not do), never importing project presentation or concrete project
values.

**Editorial voice on a machine surface is a project input, not manifold prose.** A
licence *name* and *URL* are a reference; the sentences saying what the licence
actually permits are the publication's own words and differ per licence, so they
travel on `SiteConfig.contentLicense.summary` and manifold emits them verbatim.
The welcome in `robots.txt` is the same case, and arrives as plain sentences the
manifold turns into comment lines — it owns the comment syntax, the single
`User-agent` group, and the sitemap URL derived from the origin and prefix; the project owns
what the welcome says. Without this an engine would publish one site's opinions
under a second consumer's name, which is exactly what
the Tidepool fixture exists to catch.

Manifold owns each renderer's *logic* and the registry *type*; the project
owns the registry *contents*, the sanitiser extension, and the HTML presentation.
The registry pieces:

- **The registry shape** — `{ htmlFallback, textFallback, feedElement }` per
  component, plus the `data-component` marker (`COMPONENT_MARKER`) and
  `markedComponents()`. This *shape* is a manifold contract: the field names come
  from it and are not a project's to rename (`src/lib/component-fallbacks.ts`
  says so today).
- **The registry contents** — the entries for `Diagram`, `Figure`, and any
  future component — are a **project-owned input**. Each consumer registers its
  own components; manifold consumes the registry through the typed contract
  and never hard-codes a component name. A component is thus classified twice: a
  `.astro` file is project presentation, and its registry entry is a project
  input manifold reads.
- **The feed sanitiser allow-list** (`ALLOWED` in `src/pages/rss.xml.ts`) is
  **manifold's policy with a project extension point.** The base allow-list — the
  block-level HTML, the MathML element set, the "no script, no handler, no
  foreign origin" posture, and the `viewBox`-case and `id`-survival rules — is
  manifold's, because it is a security and portability boundary every consumer
  needs identically. The site-specific SVG geometry attributes it also lists are
  a project extension of that base, carried through the `FeedSanitiserExtension`
  input above and merged additive-only. The extraction must keep the base
  reusable and let a consumer add its own renderers' elements without editing
  manifold code — so that the renderer
  does not have to decide this split on its own.

The renderers (feed, `llms-full.txt`, the page) consume the registry and the
sanitiser policy; they produce the syndication and plain-text surfaces.
The machine surfaces.

### Delivery and the static artifact

What a deployment is allowed to know, stated as the two files it receives.

**The contract is a directory and a server config.** A consumer supplies a
`dist/` of static files and an `nginx.conf`; the image is those two and a web
server. Nothing else crosses: no source, no `package.json`, no lockfile, no Node,
no manifold at all. A project that builds its `dist/` some entirely other way — a
different framework, a different language — delivers through the same image
unchanged, which is the test of whether this is a boundary or just a habit.

**Production happens once, in the pipeline, and what it verifies is what ships.**
A consumer's build job produces `dist/` and machine-checks every published claim
over those exact bytes; deployment then ships that verified `dist/` without
rebuilding from source.
copies them. The
alternative — rebuilding inside the image and proving the two builds agree — is
the shape you need when the boundary is crossed. Shipping the
verified artifact needs no such proof, which leaves `container-verify` free to
test the one thing that can still change the bytes: whether the server hands them
over untouched.

**The separation is structural, not documentary.** The `.dockerignore` is an
allow-list, so source is not present in the build context to be used by accident;
`make docker-build` refuses when `dist/` is absent rather than producing an image
from whatever was lying around; and the CI image job takes `site-build`'s
artifact as an explicit dependency, because otherwise the two run concurrently
and there is no artifact to copy.

**A prefixed site delivers the same two files.** A site built with a
[site prefix](#the-site-prefix) still produces a `dist/` with no prefix
directory in it. The host serves that `dist/` at the prefix, and the host —
not the build — redirects the bare prefix (`/my-site`) to `/my-site/`.

**How another project supplies its own delivery.** Replace the pipeline include
and keep the contract: produce a `dist/`, verify it, hand it and an `nginx.conf`
to an image that serves them. Manifold has no opinion about the rest — a
consumer may ship to object storage, a CDN, or a different server entirely, and
none of that reaches back into publishing.

---

## The feed-sanitiser boundary

The section above says *what* the feed sanitiser is — manifold's policy with a
validated project extension point. This one says what it **guarantees, against
whom**, so a reviewer can decide whether the implementation meets the contract by
reading a property rather than by inventing the next spelling of an attack.

Specifying a sanitiser boundary one counterexample at a time never converges:
fixing one spelling of an attack leaves the next spelling untested. Defining an
explicit threat model, invariants, and stop conditions lets reviewers verify
the implementation against the contract rather than guessing edge cases.

### Actors and trust

Four parties touch a feed item; only one is trusted with a reader's safety.

| Actor | Supplies | Trusted with | **Not** trusted with |
|---|---|---|---|
| **Manifold** | the sanitiser policy and every guard below | being the boundary — it is the only party that decides what reaches a reader | — |
| **The post author** | Markdown/MDX bodies, rendered to HTML by the project | authoring content | **the safety of the rendered HTML.** `renderBody` supplies *input, never safety*: whatever HTML comes back is sanitised. A reusable engine cannot assume every consumer's authors are its owner, so a rendered body is untrusted markup |
| **The consumer** (project) | `SiteConfig` scalars, the component registry, `renderBody`, and a `FeedSanitiserExtension` | wiring the build, and *widening* the allow-list additively | **weakening the sanitiser.** The sanitiser itself is not an input — a boundary a caller can replace is not a boundary. The extension is validated, add-only, and cannot reopen the boundary |
| **The feed reader** (subscriber) | nothing — it is the protected party | — | — its application parses each item's content into its own page, so the item is what we make safe |

The ticket's phrase is a **hostile consumer extension**, and the trust row for
the consumer is where it lands: the threat is an extension that — through malice
*or* through an honest mistake about what is inert — would let something reach a
reader that should not. Manifold refuses such an extension at build time rather
than trusting the comment beside it. (A consumer bent on shipping active markup
controls its whole build and has other avenues; the extension boundary is not
what stops *that*. It stops a widening that would silently expose the consumer's
*own* readers, which is the failure a build-time refusal can actually prevent.)

### What a published item must never do

The property, scoped to this boundary — the seam where an item's HTML enters a
reader's page. Four clauses; a fifth guarantee is fidelity, not safety, and is
kept separate on purpose.

- **P1 — run code.** No item can cause script to run in a reader: no scripting or
  event-bearing element, no `on*` handler, no executable-scheme URL
  (`javascript:`, `data:`, `vbscript:`), and no custom-element or `is=` upgrade
  path a reader's own registry could claim and construct.
- **P2 — fetch from a third party.** No item can cause a reader to request a
  resource from any origin but the publishing one: no third-party *fetching*
  attribute, no `url()` paint/filter/image reference that leaves the document,
  and no `<base>`/`xml:base` that silently redirects the relative references a
  value guard reads as same-document.
- **P3 — carry styling into the reader's page.** No `style` attribute or element,
  and no attribute a browser parses as CSS unless its value is inert colour or
  geometry.
- **P4 — resolve against the reader's page.** Every URL that leaves is absolute,
  so a relative reference cannot resolve against wherever the reader happens to
  be; every *fetching* reference is same-origin, while a *navigational* link may
  point anywhere, because a person chooses to follow it and refusing outbound
  citations would make the feed a worse copy of the post, not a safer one.
- **P5 — fidelity, not safety.** Every component that rendered survives into the
  item, so a post never syndicates with a silent hole where a diagram was. This
  shares machinery with the boundary (the `data-component` marker, the region
  scanner) but answers a different question, and the audit classifies it as
  fidelity rather than folding it into the safety property.

### The stop condition

The property is **decidable** because the gates that decide what reaches a reader
are **allow-lists or closed grammars, not deny-lists**:

- an element survives only if it is on the tag allow-list — the base
  (`BASE_TAGS`), plus what an extension adds, and an extension may add only a
  **vetted-inert** element (`INERT_EXTENSION_TAGS`) or a base one;
  `disallowedTagsMode: 'discard'` drops the rest;
- an attribute survives only if it is on the attribute allow-list (base
  `BASE_ATTRIBUTES`, plus extension additions);
- a URL survives only if its scheme is on the (now explicit) scheme allow-list;
- a value in the one place a value can *act* — a CSS-parsed presentation
  attribute — survives only if every function in it is on a closed inert set, and
  any `url()` in *any* extension attribute survives only if it is a same-document
  `#fragment`.

A deny-list is a list of the things its author thought of, and can always be one
spelling short; an allow-list is short by construction and fails *closed* on
anything unanticipated. The two gates that admit an extension's **names** — the
tag rule and the attribute rule — were the last deny-lists in the file, and each
was demonstrably one spelling short: the tag rule enumerated *dangerous* elements
(`NEVER_TAGS`) and so accepted `animateColor`, an SVG animation element nobody had
listed; the attribute rule refused a fixed set of URL-bearing and handler names
and so accepted `attributionsrc`, a standards-defined attribute the browser
fetches in the background. Positive classifications replace both —
`INERT_EXTENSION_TAGS`, and `rejectAttribute`'s inert-category test
(`isInertExtensionAttribute`: ARIA/`role`, `data-*`, a CSS presentation attribute,
or a vetted structural name) — so both name gates are closed like every other, and
a name manifold has not classified inert fails closed whatever the platform adds
next. So a review ends not by failing to think of the next attack but by
**enumerating the gates and showing each is closed** and wired to the pass that
resolves what it admits. That enumeration is finite. "No counterexample remains"
is not, which is why the earlier reviews could not stop.

Every gate an element, attribute, value, or scheme passes through is now an
allow-list or a closed grammar; there is no deny-list left whose completeness a
reviewer would have to take on faith. A few names that would fall in an inert
category but are unsafe anyway — `style` (a whole stylesheet), the URL-bearing
presentation shorthands (`background`) — are refused *before* the positive test,
by name; that is a precedence override for the handful of known-unsafe names, not
a deny-list carrying the boundary's completeness, which the positive classification
now owns.

Concretely, the stop condition is these demonstrations, each now executable so a
reviewer confirms rather than re-derives them:

1. **The base allow-list is inert by construction, by positive classification** —
   `assertInertBaseAllowList` (in `render.ts`, run once at module load) puts every
   base attribute in exactly one positive class: a *wired* URL attribute
   (`a[href]`/`img[src]`, which the absolutiser and same-origin check resolve), a
   pair sanctioned non-CSS (`math[display]`), or a name classified *inert*
   (`isInertBaseAttribute`). Anything else fails the build, naming itself — so a
   drift that adds `img[attributionsrc]` (a fetching attribute no URL deny-list
   named), `img[poster]`, or `svg[fill]` is refused because it is *not positively
   classified*, not because it happened to be on a list of the dangerous names
   someone thought of.
2. **The scheme allow-list is stated, not inherited** — `feedSanitiserPolicy`
   pins `allowedSchemes` to the exact set sanitize-html defaulted to, so P1 for
   `href`/`src` no longer rides silently on a library default a version bump or a
   stray option could widen.
3. **Extension admission is a positive classification, on both names** — an added
   tag must be a vetted-inert element or a base one (`INERT_EXTENSION_TAGS`); an
   added attribute must be an inert category (`isInertExtensionAttribute`:
   ARIA/`role`, `data-*`, a CSS presentation attribute, or a vetted structural
   name), with a short list of known-unsafe names refused ahead of it; and the
   value guard holds every extension value to the closed grammar regardless.
   Nothing an extension supplies can name an element *or an attribute* manifold
   has not classified inert.

Demonstrate those and the property holds. No further "did we also think of…"
round is owed — that is the point of writing them down.

### Guard audit

Every guard in `render.ts`/`surfaces.ts`, the property clause it serves, and
whether it is **load-bearing** (removing it breaks the property), **defence in
depth** (a second fence behind a load-bearing one), **fidelity** (P5, not
safety), or **soundness** (it makes another guard correct rather than adding
coverage of its own). The final column marks the guards that exist *only because
the consumer extension is a capability* — the ones a fixed allow-list would
delete, and the input to the decision that follows.

| Guard | Serves | Classification | Extension-only? |
|---|---|---|---|
| `allowedTags` + `disallowedTagsMode:'discard'` | P1/P2/P3 | **load-bearing** — the primary allow-list over untrusted post HTML | no |
| `allowedAttributes` allow-list | P1/P2/P3 | **load-bearing** | no |
| `allowedSchemes` (now explicit) | P1 (schemes) | **load-bearing** — the whole `javascript:`/`data:` defence for `href`/`src`; now explicit | no |
| absolutising (`transformTags` over `URL_ATTRIBUTES`) | P4 | **load-bearing** — relative → absolute so refs can't resolve against the reader | no |
| `assertSameOriginFetches` (`FETCHING_ATTRIBUTES`) | P2/P4 | **load-bearing** — no third-party *fetch* | no |
| `unsafeCssValue` (closed `SAFE_CSS_FUNCTIONS`, same-document `url()`) | P2/P3 | **load-bearing** *when* an extension adds a CSS-valued attribute (SVG paint servers) | effectively — the base holds no CSS-valued attribute |
| `assertInertBaseAllowList` (new) | P2/P3/P4 (meta) | **load-bearing** — the executable stop condition for the base: positively classifies every base attribute (wired URL, sanctioned non-CSS, or inert), so a drift like `img[attributionsrc]` a deny-list would miss fails closed | no |
| `rejectTag` — `INERT_EXTENSION_TAGS` allow-list (+ custom-element and name-format checks) | P1/P2 | **load-bearing for the extension threat** — the positive gate admitting only vetted-inert elements; replaces an earlier `NEVER_TAGS` deny-list that was one spelling short (`animateColor`) | **yes** |
| `rejectAttribute` + `isInertExtensionAttribute` (ARIA/`role`, `data-*`, presentation, vetted structural) | P1/P2/P3 | **load-bearing for the extension threat** — the positive gate admitting only inert-category attribute names, with a short known-unsafe set (`on*`, `style`, `is`, URL-bearing) refused ahead of it; replaces an earlier deny-list that accepted the fetching `attributionsrc` | **yes** |
| `extensionAttributes` keyed by `tag/attr`, not name | soundness of `unsafeCssValue` | **soundness (round-artifact)** — stops an addition on one element reclassifying the same name on another | **yes** |
| `decodeCssEscapes`, nesting-aware `FUNCTION_TOKEN`, parsed (not substring) checks | soundness of `unsafeCssValue` / structural checks | **soundness (round-artifact)** — a value/structure question answered about the real document, not its spelling | mostly |
| `parser.lowerCaseAttributeNames:false` | fidelity (`viewBox`) | **fidelity** — a mis-cased SVG attribute renders wrong, not unsafe | no |
| `withHtmlFallbacks` marker rule, `assertComponentsSurvived` | P5 | **fidelity** — no silent hole where a component was | no |
| `xmlText` on `customData` | feed XML well-formedness | **adjacent** — a project scalar can't become an element; not the reader-execution property | no |

Two readings fall out of the table. First, the base boundary over **untrusted
post HTML** rests on a small set of load-bearing, allow-list-shaped guards (the
tag/attribute allow-lists, the scheme allow-list, absolutising, the same-origin
check, the base-inertness invariant). Second, a large fraction of the remaining
guards — every "extension-only: yes" row — exists solely because a consumer can
widen the list. That is the input to the decision below.

### The decision: is the extension a capability manifold should offer at all?

**Kept, but as *selection from a manifold-owned catalogue*, not open widening.**
A fixed manifold-owned inert catalogue lets consumers opt into vetted markup
without opening arbitrary extension surface:

- **The set an extension may draw from is manifold-owned and fixed**
  (`INERT_EXTENSION_TAGS`, and the `rejectAttribute` rule for attributes). This is
  the ticket's "fixed manifold-owned allow-list". A consumer cannot name an element
  manifold has not classified inert; a genuinely new one is added by a manifold
  edit that vets it — the ticket's "review of each consumer's additions". The
  earlier consumer-open deny-list, which let a consumer name *anything* not
  thought dangerous, is exactly what accepted `animateColor`; a security boundary
  a consumer can widen with an unvetted name is not a boundary.
- **What the extension still owns is *per-feed selection*** — which of the vetted
  elements *this* publication enables (for example, inert SVG geometry;
  the Tidepool fixture
  selects `aside`. Neither carries the other's elements, so a fixed *union* list
  applied to every feed — one consumer's SVG dead weight in another's — is avoided,
  and the milestone's minimalism ("nothing added on the strength of one consumer")
  is kept per feed. This is the value the extension retains once the *catalogue*
  is manifold-owned.
- **This keeps the second-consumer criterion for the common case and is honest about the rare
  one.** Tidepool proves a consumer builds *without editing manifold implementation
  files*; selecting `aside` from the catalogue is consumer code and needs no
  manifold edit. Enrolling a *novel* inert element in the catalogue does need one —
  but that is a rare, security-reviewed event, not the build-a-consumer path, and
  a security allow-list that grows only by review is the correct shape, not a
  regression.
- **The catalogue must be enforced in code, not merely described.** The value
  guard (`unsafeCssValue`) is load-bearing because presentation attributes carry
  `url()` paint servers whether the element is base or extension, and the tag
  catalogue is load-bearing because a consumer-named element is untrusted until
  manifold has classified it inert. A version of "fixed list plus review" that lived
  only in a document — a prose list of blessed elements and a promise to check
  additions — would be a boundary a typo walks through. Enforcing the catalogue as
  `INERT_EXTENSION_TAGS` + the reject rules, refused at build time, is what makes
  the review's endpoint an executable fact rather than an intention.

What positive classification changes is the **shape of the two name gates**, and that is what ends the
non-convergence. The extension tag rule and the extension attribute rule were the
deny-lists left — each admitted whatever nobody had thought to forbid — so a review
of either could only ever find the next name it forgot (`animateColor` for tags,
`attributionsrc` for attributes), never demonstrate it was done. Turned into the
positive `INERT_EXTENSION_TAGS` and `isInertExtensionAttribute` classifications,
both are closed like every other gate, and a reviewer confirms the gates are closed
(finite) instead of hunting the next spelling (infinite). That the base is inert
*by construction* in both its resource-naming and its CSS-parsed halves
(`assertInertBaseAllowList`), that the scheme set is *stated* (`allowedSchemes`),
and that both name gates are *positive* classifications are the facts that make the
confirmation possible; previously the base and scheme facts were true only by
inheritance and the name gates were deny-lists, and a review could point at none of
them.

**Byte-preserving extension semantics.** `allowedSchemes` is pinned to the set sanitize-html already used; the base
invariant only refuses a base manifold does not currently have; and the positive
tag and attribute classifications admit exactly the elements and attributes both
consumers already select (the SVG set, its geometry/presentation/ARIA attributes,
and `aside`), so the same markup reaches the same sanitiser. The
migration-equivalence harness confirms the generated `dist/` is unchanged against
the pinned baseline.

---

## File classification

**The divisions worked through a reference consumer publication.** Every path
below is a typical path in a consumer repository, not in this repository — its
`src/`, `public/`, verification scripts, and static delivery config. The table
is kept as a worked example because a reader learns the boundary faster from a
concrete publication's file layout than from an abstraction. Rows marked
**site policy** or **site presentation** are *the consumer's* decisions, never
manifold's guarantees — manifold does not own anybody's font licence or
JavaScript budget.

Rejected: deleting these two sections (loses the worked example that makes the
rest readable), and keeping them unlabelled (manifold would appear to own a
consumer's taste).

Each path is classified at its actual seam — build inputs, published assets, and
static delivery alike, grouped where a whole subtree shares a division. Most
paths sit in a single division; a few genuinely span two (a route file that is
thin glue *and* a renderer, a file that is both a manifold contract *and* a
project input), and those rows name a **primary + secondary** responsibility on
purpose rather than being forced into one. A fresh implementer uses this table
to decide where a responsibility belongs; a path not covered here (or by the
explicit exclusions below) is new, and its division must be argued in the merge
request that adds it.

| File / path | Division | Notes |
|---|---|---|
| `astro.config.mjs` | **composition root** | site URL, integrations, the explicit `unified()` Markdown processor the mathematics rule depends on, the consumer's rehype typesetter for that mathematics (see *Typeset mathematics is the consumer's*), syntax highlighting, and theme wiring. Wires manifold; the `unified()` pipeline is engine-shaped but is *named* here by the consumer |
| `src/pages/posts/[...slug].astro` | composition root (route glue) | thin: renders a post through the project's `PostLayout` |
| `src/pages/posts/[...slug].md.ts`, `[...slug].mdx.ts` | composition root (route glue) | thin: read the source (I/O manifold does not do) and hand it to manifold's `renderSource` |
| `src/pages/rss.xml.ts` | composition root (route glue) + **project input** (sanitiser extension) | the renderer is manifold's; what stays with the consumer is the Container, the MDX server renderer, the `renderBody` closure, and any site-specific SVG-geometry extension |
| `src/pages/llms.txt.ts`, `llms-full.txt.ts` | composition root (route glue) | the generators are manifold's; the routes gather posts, `SITE`, and the registry |
| `src/pages/robots.txt.ts` | composition root (route glue) + **project input** (editorial) | the generator is manifold's; the welcome — including any crawler list — is the site's words, supplied as `preamble` |
| `src/pages/index.astro` | composition root (route glue) + **project presentation** | loads/draft-filters/sorts the collection (composition-root filtering) and renders the index (presentation); homepage heading + intro are project-owned editorial input |
| `src/pages/about.astro` | **project presentation** | the Astro template/layout and JSON-LD wiring; heading, document title, description, prose, and licence *voice* are project-owned editorial input, while licence *facts* come from `SITE` |
| `src/lib/post-source.ts` | composition root (I/O) | reads a post's file off disk. The `.md`/`.mdx` extension claim and the response's media type are manifold's (`content`, `surfaces`) and are re-exported here; the disk read stays because manifold is I/O-free |
| `src/lib/component-fallbacks.ts` | **project input** (registry contents) | the `{htmlFallback,textFallback,feedElement}` *shape*, the marker, and the scanner are manifold's and are re-exported here; the concrete component entries are the project's |
| `src/content.config.ts` | **core contract + project input** | the schema invariants are manifold's; the concrete field set is the project's admission gate |
| `src/consts.ts` | **project input** (SiteConfig source) | identity, licences, nav; the typed `SiteConfig` object (`SITE`) the layouts and machine surfaces read. Carries `contentLicense.summary` — the licence's terms in the publication's words |
| `src/editorial.ts` | **project input** (editorial voice) | optional module for homepage and About prose — heading, intro, lede, body, contact, and licence *voice*; a second project replaces it like `SITE`, while licence *facts* stay in `consts.ts` so rendered surfaces cannot drift |
| `src/content/posts/**` | **project input** (editorial) | the publication's posts or documents |
| `src/assets/**` | **project input** (assets) | diagrams and images, through Astro's build pipeline |
| `public/fonts/*` | **project input** (asset / licensing) | self-hosted font files and their licence notices; whether `LICENSE` enumerates vendored assets under `public/` is a **site-policy** check, not a manifold invariant — manifold owns only structured content-licence presence and consistent propagation |
| `src/components/Diagram.astro`, `Figure.astro` | **project presentation** (registered) | emit `data-component`; each has a registry entry (a project input) |
| `src/components/Header.astro`, `Footer.astro`, `PostCard.astro`, `FormattedDate.astro` | **project presentation** | site chrome |
| `src/layouts/BaseLayout.astro`, `PostLayout.astro` | **project presentation** | page shells; carry metadata manifold's rules check |
| `src/styles/global.css` | **project presentation** | |
| `scripts/verify.mjs` (and any site-policy checks) | **verification** (cross-cutting) | reads built output; manifold contract checks come from `@maquinista-dev/manifold/verify` while site-policy checks stay in the consumer |
| `package.json` → `publishedSurfaces` | **project declaration read by verification** | the surfaces a build owes; a project statement the checker enforces, not manifold code |
| `package.json` (deps, scripts, engines) | composition root / delivery | pinned deps and the wrapped build |
| CI workflow / static host or container config | **delivery** (production + runtime) | production CI builds and verifies `dist/` from source; runtime delivery serves `dist/` only and reads no source |
| `LICENSE`, `LICENSE-CONTENT` | **project input** (identity) | the grants the metadata rules check against |
| `tsconfig.json`, `pnpm-lock.yaml` | composition root (toolchain) | |

**Tidepool** lives under `examples/**` — in *this* repository — and is classified
as a unit rather than line by line, because it is a *second instance* of the
divisions this table already names, not new responsibilities. `examples/tidepool`
is a **composition root** (`astro.config.mjs`, the route glue under
`src/pages/`) with its own **project inputs** (`src/consts.ts`,
`src/content/**`, `src/content.config.ts`, `src/lib/**`, and its own identity
grants `LICENSE`/`LICENSE-CONTENT`) and **project presentation**
(`src/layouts/**`, `src/components/**`, `src/styles/**`) — the same seams an
external consumer supplies, proven in-repository with a different publication's
identity and licence. Its grants are its own precisely because manifold
publishes under whatever licence its consumer supplies: Tidepool's are
Apache-2.0 and CC BY-SA 4.0, and this repository's root `LICENSE` names
`examples/` as separately licensed so the boundary is unambiguous. It is a
fixture, not delivery: it has no deployment config.
`scripts/check-consumers.mjs` is **verification** (cross-cutting), the harness
that runs manifold's contract checks over its consumers and asserts manifold
imports nothing from any of them. The manual's [post chapter](manual/posts.md)
is the how-to that walks through building such a consumer.

**Project-site** (`examples/project-site`) is classified
the same way, as a unit:

- **Composition root:** `astro.config.mjs` (which selects the presentation
  variant via `PROJECT_SITE_VARIANT` and wires `manifoldDocs` from
  `@maquinista-dev/manifold/astro`) plus the thin entry modules
  `src/manifold-base.ts`, `src/manifold.ledger.ts`, and `src/manifold.harbor.ts`.
- **Project inputs:** `src/site.ts`, `src/landing.ts`, `src/catalog.ts`,
  `src/navigation.ts`, `src/schema.ts`, `src/content.config.ts`,
  `src/lib/components.ts`, `src/content/**`, `public/downloads/**`,
  `public/diagrams/**`, `diagrams/provenance.json`, `figures/**` (the fixture's
  own vendored Typst packages, fonts, theme, and sources), and its `LICENSE`.
- **Presentation:** supplied by the optional packaged themes
  (`@maquinista-dev/manifold/themes/ledger/*`, `/themes/harbor/*`, and shared
  `/themes/Head.astro`) rather than copied local Astro components.
- **Verification (consumer-owned policy):** `manifold.verify.ts`, executed by
  `manifold verify` (`@maquinista-dev/manifold/tools`), plus `manifold figures`
  for the fixture's offline Typst figures.

*Reversal note:* When `examples/project-site` was originally introduced,
the fixture carried its own explicit route glue under `src/pages/`, shared
helpers under `src/lib/{site,page}.ts`, two copied presentation trees under
`src/variants/{harbor,ledger}/` with `src/components/Head.astro`, and copied
verification/figure scripts under `scripts/{check-conformance,typeset-math,diagrams,images,figures,flatten-svg}.mjs`.
Those duplicated layers existed before the additive
consumer surfaces (`/tools`, `/themes`, `/themes/{ledger,harbor}`, `/astro`,
and `bin.manifold`). Reclassifying `examples/project-site` onto the packaged
surfaces removes those local copies while keeping every project input, strict
per-page verification expectation, and negative control intact; `examples/tidepool`
remains on explicit `src/pages/*` routes and project-owned layouts to continue
proving the explicit-route boundary.

`scripts/check-project-site.mjs`, `scripts/lib/packed-consumer.mjs` and
`scripts/lib/compare-builds.mjs` are manifold-side **verification**, and so are
`scripts/check-guide.mjs` and `scripts/lib/manual.mjs`, which execute the
consumer manual's clean-room `manifold init` tutorial, post-init fixture files,
and `manifold upgrade`. It is a test and teaching fixture, not
delivery and not a generator: no deploy job, no CI include, no site repository.
`examples/strict-consumer` is a manifest and a README only; it and
`scripts/check-consumer-pins.mjs`, `scripts/required-consumer-pins.mjs` and
`scripts/lib/consumer-pins.mjs` are manifold-side **verification** as well
([Consumer resolution gate](#consumer-resolution-gate)).

**Deliberate exclusions.** Two groups carry no manifold/site/delivery
responsibility and are intentionally unplaced: documentation
(`README.md`, `docs/**`, including this file) and repo hygiene
(`.gitignore`). Everything else that a build reads, a page serves, a checker
asserts over, or a deploy ships is placed in the table.

Several route files are dual-classified in the mechanical sense — a thin
composition-root adapter that also holds a renderer or presentation. Beyond
those, `src/content.config.ts` earns a **deeper dual classification** the
extraction must respect on both halves, because it mixes a manifold contract with
a project input: the schema invariants are manifold's, the concrete field set
is the project's admission gate. `src/lib/component-fallbacks.ts` was the second
such file until it was separated cleanly — the shape moved to manifold and the
file is now project input that re-exports it. Missing a half is how a boundary
mistakes a site-specific policy for a reusable invariant.

---

## Check classification

**Worked through a reference consumer publication.** Every assertion a
publication can make is placed in the division that owns it. The file table
above says where code *lives*; this says whose *guarantee* each check is, which
is a different question and the one that decides what a consumer inherits.

Read the **Owner** column carefully: the rows marked **manifold contract** and
**renderer contract** are what a consumer inherits by installing the package. The
rows marked **site policy**, **site presentation**, **release gate**, and
**delivery** are a consumer's own decisions, kept here because seeing the two
kinds side by side is what makes the distinction concrete. A different consumer
inherits the first two and none of the rest.

Four owners, and the test for each is a question about a hypothetical consumer:

- **Manifold contract** — would a different publication, with different content
  and its own templates, still need this to be true? Then manifold owns it.
- **Renderer contract** — is it about what survives the trip to a surface that
  cannot run a component? The registry and the feed own it.
- **Site presentation** — is it one publication's taste, budget, or editorial
  stance? A consumer may disagree and still be correct.
- **Release gate** — does it decide whether *this* build may be published, rather
  than whether it is well-formed?

| Assertion group | Sites | Owner | Why |
|---|---:|---|---|
| Discovery — canonical, Open Graph, `twitter:card`, JSON-LD agreement with frontmatter, sitemap shape and completeness, `robots.txt` directive set | 44 | **manifold contract** | These are correctness rules over values the project supplies: `og:url` equals the canonical, JSON-LD dates match the frontmatter, the sitemap lists exactly the pages built. Every consumer needs all of it identically. The *values* stay the project's |
| Machine surfaces — `llms.txt` / `llms-full.txt` shape, coverage, absolute URLs | 6 | **manifold contract** | The format is manifold's; the posts are the project's |
| Raw source — every published post's `.md`/`.mdx` served verbatim | 5 | **manifold contract** | The verbatim guarantee is what makes the fork affordance real, whoever publishes |
| Draft exclusion — no drafted post on any surface, no file named for one | 2 | **manifold contract** | Stated once per surface on purpose, so no single omission leaks |
| Images carry alt text | 2 | **manifold contract** | The schema refuses `heroImage` without `heroAlt`; this asserts it over the rendered page. Accessibility is not a taste |
| Self-hosted assets only — no third-party origin, no executable scheme, no `<base href>` hijack, no off-site `meta refresh`, no third-party `url()` in CSS | 6 | **manifold contract** | The same no-foreign-origin posture the feed sanitiser holds, one layer out. A consumer that wanted third-party assets would be choosing a different contract, not configuring this one |
| Feed — XML validity, item completeness, absolute URLs, sanitiser survival, `<copyright>` | 14 | **renderer contract** | What the feed renderer owes, asserted over its output |
| Rich content + component fallbacks — every component a post uses is registered; its render survives | 3 | **renderer contract** | The registry contract, from the other side |
| Licence *presence and propagation* — a content licence exists, is structured, and says the same thing on the footer, the feed, and both `llms*.txt` | part of 16 | **manifold contract** | "Four copies cannot disagree" is a guarantee any publication needs |
| Licence *identity* — the licence **is** a specific grant (e.g. CC BY 4.0); vendored works are checked against the site's licence policy | part of 16 | **site policy** | A consumer publishes under its own terms, so requiring one specific licence belongs to the site, not manifold |
| No repository link | part of 16 | **site policy** | Repository visibility is a site-level policy, not a manifold guarantee: a public site may link to its source repository while a private site omits it |
| JavaScript budget — e.g. an inline-script hash budget | 7 | **site presentation** | One publication's budget. A consumer may ship JavaScript and still be correct |
| Pinned dependencies — exact versions in every workspace manifest | 2 | **site policy** | Repository hygiene, not a publishing guarantee |
| Reading measure, horizontal overflow, request count (`check:browser`) | — | **site presentation** | Taste, measured. A different publication sets a different measure |
| Published placeholder refused (`check:launch-gate`) | — | **release gate** | The *rule* (`placeholder: true` without `draft: true`) is manifold's; deciding that a release branch may not ship one is this project's release policy |
| Container serves `dist/` byte-identically (`check:container`) | — | **delivery** | Not one of the four: it verifies transport, and belongs with [Delivery and the static artifact](#delivery-and-the-static-artifact) |

**Two groups are deliberately split rather than assigned.** The licensing checks
and the openness checks each contain both a manifold guarantee and a site
decision, and the split runs through the middle of one function. Naming which
half is which is the prerequisite for moving either — and is why this
classification is a deliverable rather than a preamble.

**What the split gives consumers.** A consumer gains the manifold-owned rows as
conformance checks it can run against its own build through
`@maquinista-dev/manifold/verify`; it inherits none of the site-policy or
presentation rows, and may layer its own site-specific checks alongside them.


## Package and subpath boundaries

**One package, with internal public subpaths.** The existing minimalist
presentation stays optional and separate from manifold (locked decision, 2026-09-02). One
package keeps the module boundaries without creating package-version
coordination between parts that always ship together.

The subpaths mirror the divisions, so an import path states which contract it is
crossing:

| Subpath (indicative) | Owns | Consumed by |
|---|---|---|
| `…/content` | schema builder, entry→`PublishedPost` normalisation, draft filter + placeholder launch-gate validation, newest-first ordering, source-format identification; the undated document model and the publication catalog (consumer-resolved paths, collision keys, static resources, the raw-source capability) | route glue, machine renderers, reading a file off disk |
| `…/render` | MDX flattening, the feed sanitiser *policy* and its value guard, the component-registry shape and region scanner | feed and `llms-full` renderers, **rendering a component** (a project capability, supplied as `renderBody`) |
| `…/metadata` | canonical / OG / `twitter:card` / JSON-LD builders | page layouts |
| `…/surfaces` | `llms.txt` / `llms-full.txt` / `robots.txt` / feed generators as thin composables | route glue |
| `…/verify` (contract checks) | manifold-invariant assertions (surface presence, licence propagation, draft exclusion, the renderer/registry contract) | CI, the consuming project's own site-policy checks |

These names are indicative, not normative: the ticket that creates the package fixes the exact
subpath strings. What is normative is the *shape*: subpaths follow the
divisions, and a consumer imports a contract, never reaches into an internal
module.

**Verification boundary.**
Manifold-contract checks ship through `@maquinista-dev/manifold/verify` and
parameterise source roots, package-manifest paths, and output roots so they run
against any consumer layout. Consumer site-policy checks stay in each
consumer's repository.

**No template configuration language.** Templates are ordinary Astro components
the project owns and composes explicitly at the composition root. Manifold
exposes typed functions and contracts, not a declarative theme/config DSL that
generates markup. This is the locked "explicit thin adapters over injected
routes or a large template-configuration API" decision, and it is the boundary
the package must not cross: the moment a consumer configures presentation
through manifold data instead of writing a component, manifold has grown a CMS —
an explicit non-goal.

### Additive tooling, opt-in integration, and theme boundaries

Added to reduce per-site
boilerplate for documentation-site fleets without weakening any core invariant.
The five core subpaths (`/content`, `/metadata`, `/render`, `/surfaces`,
`/verify`) remain strictly I/O-free, backwards-compatible, and never import the
additive subpaths below.

| Additive surface | Owns | Boundary |
|---|---|---|
| `@maquinista-dev/manifold/tools` + `bin.manifold` | Node/filesystem verification runner (`verifyDocumentSite`, `loadMarkdownCollections`, `ManifoldVerifyConfig`), automatic/strict math, diagram/inert-SVG, and image checkers, `flattenSvg`, and the locked offline Typst figure toolchain (`manifold figures`) | Sits outside the five I/O-free core subpaths; `dist/cli.js` imports only Node built-ins at top level and lazy-loads subcommands. Typst provenance binds by default to the executing packaged normalizer module (`@maquinista-dev/manifold/tools/flatten-svg`), never a thin local shim. LGPL Typst packages and DejaVu fonts stay in the consumer repository and are never bundled inside `@maquinista-dev/manifold`. |
| `@maquinista-dev/manifold/themes` (and optional packaged themes) | Shared pure TypeScript presentation prop contract (`DocumentPage`, `LandingProps`, `DocumentLayoutProps`, `NoteProps`, `DiagramProps`, `FigureProps`, `ThemeComponents`, `themeSiteHref`, `diagramDescriptionId`, `figureWords`, `CODE_COPY_SCRIPT`, `CODE_COPY_SCRIPT_ATTR`, `isAllowedThemeScript`), plus optional self-hosted `ledger` / `harbor` Astro themes | Core manifold stays HTML/CSS-free and exposes no declarative template-configuration DSL. Optional packaged themes implement the same typed contract as any custom consumer layout and carry upstream SIL OFL 1.1 notices alongside the MIT package license. **Recorded narrow script-allowlist refinement:** earlier build-time page verifiers (`typeset-math`, `diagrams`, `images`) rejected every non-JSON-LD `<script>`. Packaged `ledger` and `harbor` `DocumentLayout.astro` and `Landing.astro` now emit one canonical inline progressive-enhancement copy-code script (`<script is:inline data-manifold-copy>`, zero remote fetches, zero inline `<svg>`, zero server-HTML or `/llms-full.txt` mutation). The three verifiers preserve the existing normalized `application/ld+json` exemption verbatim and additively allow only `isAllowedThemeScript(attribs, body)` (exact canonical body match, no `src`, no extra attributes); any tampered or arbitrary `<script>` still fails, and custom themes (`Head.astro`, `examples/tidepool`) emit zero executable scripts. |
| `@maquinista-dev/manifold/astro` | Opt-in Astro integration (`manifoldDocs`) and thin explicit-route helpers (`createDocumentPageProps`, `createLandingProps`, `createSurfaceHandlers`) | **Recorded opt-in reversal of the blanket injected-routes ban:** the earlier rule forbade injected routes unconditionally so every site stayed a visible composition root. For fleets of documentation sites, copying identical machine-surface and document route files across repositories proved repetitive without adding clarity. Route injection is therefore admitted **strictly on explicit opt-in** (`routes: true` or selective keys; omitted/`false` stays context-only with zero injected routes), enforces fail-closed collision checks against explicit `src/pages/` routes, and preserves explicit `src/pages/*` composition untouched for every site that prefers it (`examples/tidepool`, the original consumer repository). |

**Node-loadable verifier input contract (`ManifoldVerifyConfig`).** Astro's
`astro:content` virtual module is unavailable to a post-build Node CLI. Rather
than silently skipping checks or duplicating URL/schema rules, `manifold verify`
requires a consumer-supplied Node-loadable config (`manifold.verify.{ts,mts,mjs,js}`
or `--config <path>`) importing the site's own pure `src/catalog.ts`,
`src/schema.ts`, `src/lib/components.ts`, and declared `fixedSurfaces`. If the
config or any required field is absent, `manifold verify` exits visibly with
code `2`.

**Registry distribution was deferred, and the deferral has expired by its own
terms.** Publishing manifold to a package registry and installing it across
repositories was deliberately postponed "until the boundary is proven by a second
workspace consumer".
Tidepool proved it and the extraction
closed with a retro, so the next section replaces the deferral rather than
restating it.

---

## Distribution and repository boundary

Everything above defines the boundary between manifold and *a* consumer. This
section defines it across repositories: manifold lives in this repository, and
each production site is an ordinary external consumer of it,
installing a published package like anyone else would.

Each decision below records the alternative that was rejected and why. This
document lives with manifold because the decisions must live with the code they
govern: a contract the consumer owns is a contract the package can violate.

### Package identity

The package is **`@maquinista-dev/manifold`**, with five core public subpaths
(`@maquinista-dev/manifold/content`, `/render`, `/metadata`, `/surfaces`,
`/verify`) plus the additive `/astro`, `/themes`, and `/tools` subpaths.

The `@maquinista-dev` scope is reserved defensively on npmjs.org and kept
**empty**: nothing is ever published to npmjs.org, and the reservation prevents
dependency-confusion squatting against the package's published scope. Additional
packages, if ever introduced, can sit at `@maquinista-dev/<name>` under the
same scope.

### Dependency policy: which dependencies become peers

Manifold has six runtime dependencies today, all exact-pinned. Three become
**exact-pinned `peerDependencies`**, three stay `dependencies`:

| Dependency | Imported by | After the split | Why |
|---|---|---|---|
| `astro` | `content.ts` (`astro/zod`) | **peer**, exact | The content schema is built with the *consumer's* Astro `zod`. Two Astro instances mean the schema is built by one and validated by the other — the failure is silent, not a resolution error |
| `@mdx-js/mdx` | `render.ts` (`createProcessor`) | **peer**, exact | Manifold parses the MDX body the consumer's `@astrojs/mdx` compiles. `@astrojs/mdx@7.0.5` depends on `@mdx-js/mdx@^3.1.1` — a *range* — so across repositories the compiler and manifold can resolve different 3.x parsers. A parser that disagrees with the compiler is not reading the file. *Route-qualified: it is the compiler only on the explicit unified route — see below* |
| `remark-math` | `render.ts` | **peer**, exact | The same argument one layer down: the consumer names `remarkMath` in its own `unified()` processor (`astro.config.mjs`), and manifold runs it again to flatten. Both must be the same plugin, or the `math`/`inlineMath` nodes differ. *Holds on the unified route; see below* |
| `@astrojs/rss` | `surfaces.ts` | dependency | Verified to import `fast-xml-parser`, `piccolore`, and `zod/v4` — never `astro`. It is a serializer manifold owns, not a shared instance |
| `sanitize-html` | `surfaces.ts` | dependency | The feed sanitiser is a security boundary; a consumer must not be able to substitute it. Declares no peers |
| `htmlparser2` | `render.ts`, `verify.ts` | dependency | Manifold's own structural parser, so the checks ask about elements rather than about regular expressions. Declares no peers. Pinned exactly, and held inside the range `sanitize-html` declares so the two requirements **overlap** — which lets npm deduplicate where its topology allows, and refuses a pin that would force incompatible parser versions. It is *not* coupled to the copy the sanitiser parses with, and no physical-instance promise is made; see below |

**Exact, not a range, on the peers.** A caret range is the usual advice and is
wrong here: manifold's guarantee is that its parse agrees with the consumer's
compiler, and a range permits exactly the disagreement the peer exists to
prevent. The cost is that every consumer moves its pin in lockstep with
manifold, which is why a peer change is an *incompatible* change under the
versioning rule below whatever the API did.

Note that `astro@7.4.1` itself peers on `@astrojs/markdown-remark@^7.3.0` — a
range, as `astro@7.3.2` did, where `astro@7.2.0` pinned the exact `7.2.2`. That
stays the consumer's obligation either way; manifold does not restate it.

**The parser-is-the-compiler premise holds on one route, not on every route —
reversed.** The two
peer rows above, and the paragraph on exact pins, were written as if every
consumer compiles MDX with `@mdx-js/mdx`. The investigation in
Investigation showed that was never
true for a consumer on Astro's default configuration: `astro@7.3.2` defaults
`markdown.processor` to `satteri()` (as `astro@7.4.1` still does), which compiles MDX through its own
pipeline and runs no remark plugins. That was already so under
`@astrojs/mdx@7.0.5`. Stated precisely:

- **`@mdx-js/mdx` is manifold's own parser**, for the MDX flattening behind
  `llms-full.txt` and for the `.md`/`.mdx` source surfaces (`plainMarkdown`,
  `mdxConstructsIn` in `render.ts`). Headings, the table of contents and
  heading ids come from the consumer's own `render()`; frontmatter comes from
  `@astrojs/mdx`.
- **On the unified route it is also the consumer's compiler.** A consumer that
  names `markdown: { processor: unified({ remarkPlugins: [remarkMath] }) }`
  (from `@astrojs/markdown-remark`) compiles with `@mdx-js/mdx` and
  `remark-math`, and `@astrojs/markdown-remark` depends on `@mdx-js/mdx` by a
  range. That is the case the exact peers were written for, and it is why both
  stay exact shared peers. It is also the only route on which mathematics
  works, so it is the supported recipe for a site with mathematics.
- **On the default satteri route the peer guarantees nothing about agreement.**
  Agreement was verified, on `@astrojs/mdx` 7.0.5, 8.0.1 and 8.1.0, for the
  constructs exercised: frontmatter, headings, links and anchors,
  components, comments, raw HTML, ESM and expressions. It fails for
  mathematics, which manifold parses and the default route does not: math
  containing braces fails the build, and brace-free math compiles to literal
  `$…$` text without an error. GFM tables, footnotes, task lists and
  directives were not exercised on either route, so no agreement is claimed
  for them.

No peer moved. The reasoning above the reversal is kept because it is still
the reason for the peers, on the route where it applies.
`examples/project-site` names the unified route and its check asserts the
mathematics markup that only that route emits; `examples/tidepool` has no
mathematics and stays on the default route, so the two fixtures cover both. A
`verify` check that refuses literal mathematics on the default route was
deferred as a separate, additive change.

**Typeset mathematics is the consumer's — and the fixture now proves the
typesetting, not only the parse.** The paragraph above
said the fixture's check asserts the mathematics *markup*: the
`math-inline`/`math-display` classes on `language-math` code. That proved which
route parsed the TeX and nothing about whether a reader sees a formula, so the recipe
replaced it. Stated as decisions:

- **The renderer is consumer configuration, never an engine dependency.** The
  supported recipe adds `rehype-katex` beside `remarkMath` on the same explicit
  `unified()` route, and imports `katex`'s stylesheet in the consumer's own
  page. Typesetting runs at build time: each formula becomes KaTeX HTML
  (`aria-hidden`) plus MathML that carries the TeX in an
  `application/x-tex` annotation. The stylesheet and fonts are bundled into
  the consumer's `_astro/`; no client script and no other origin is involved.
  manifold imports neither package, names no renderer, and adds no `verify`
  check: a site without mathematics changes nothing.
- **Exact pins, in the consumer's manifest.** `rehype-katex@7.0.1` and
  `katex@0.16.47` are dependencies of `examples/project-site` and of the
  manual's tutorial, which stay equal under the existing manifest-equality
  rule, so `check:consumer-pins` resolves them with everything else. They are
  not manifold peers and do not enter `consumer-pins.json` (regenerated and
  unchanged).
- **Invalid TeX is a publication error, enforced by the consumer's check.**
  `rehype-katex` does not stop the build on a KaTeX parse error, and on these
  pins Astro prints nothing; it publishes the source in a
  `<span class="katex-error">`. The fixture's `pnpm run verify` refuses any
  page that contains one.
- **The check names its formulas.** The fixture's conformance script lists, per
  page and in order, the TeX each page must typeset and the text that must stay
  text (a price, escaped dollars, code). It reads the TeX from each formula's
  MathML annotation, so it never searches a page for dollar signs, and an
  unlisted formula is a finding. It also requires a local KaTeX stylesheet,
  emitted local fonts, no client script on a page with mathematics (other than
  JSON-LD and Manifold's exact canonical inline copy-code script),
  and the authored TeX in the raw source and `/llms-full.txt`. Each guard has a focused
  negative test that goes unreported when the guard is switched off
  (`scripts/test/typeset-math.test.mjs`), and `check:project-site` breaks the
  real build six ways.
- **Pages, not feeds.** The recipe is proven for pages. No fixture builds a feed
  with typeset mathematics, so no claim is made about it, and the feed
  sanitiser's base allow-list (block prose HTML plus MathML) is not widened for
  KaTeX's HTML.
- **What the checks do not prove:** how a formula looks in a browser. They
  prove structure, accessible semantics and the presence of every asset.

Compatibility: the published artifact is unchanged — no export, `verify`
verdict, peer or `engines` floor moved, and `packages/engine` is untouched — so
This recipe is in no compatibility class and needs no release. The recipe works with `0.2.2` as
published.

**Diagrams are the consumer's too — static files, shown as images, with a
generation gate and an offline gate kept apart.** The registry
shape already anticipated diagrams (`textFallback` exists because "a diagram is
an inlined SVG and a figure is an `<img>`"), and the feed policy already vets
inline SVG geometry. The fixture proves a document-site recipe on that boundary without
changing it. Stated as decisions:

- **A diagram is a committed static SVG, delivered as `<img>` inside a
  `<figure data-component="Diagram">`, never inline.** Mermaid's output carries
  a `<style>` element and `style=` attributes. `INERT_EXTENSION_TAGS` has no
  `style` and `rejectAttribute` refuses `style`, on purpose, so inline Mermaid
  SVG cannot enter a feed without widening the policy — which this recipe does not do.
  Through `<img>`, the SVG's stylesheet and ids stay inside its own document,
  so two diagrams on one page cannot collide, and nothing in it runs. Rendering
  an imported `.svg` as an Astro component would inline it, so the recipe uses
  the file's URL.
- **The accessible name and description are HTML, not SVG.** An SVG's
  `<title>`/`<desc>` are not exposed through `<img>`. The `<img>` carries `alt`,
  the figure carries a `<figcaption>`, and `aria-describedby` names a visible
  description. The registry entry's `textFallback` carries the same caption and
  description into `/llms-full.txt`; the raw `.mdx` keeps the `<Diagram src>`
  reference, and the fixture's provenance manifest maps a generated file back
  to its source. Authoring is `<Diagram src alt caption description />` in
  `.mdx`, all four literal; a fenced `mermaid` block is not a diagram.
- **Offline generation and verification.** Figures are compiled offline with
  Typst (see the Typst figure recipe below), flattened to an inert SVG subset,
  and verified against committed provenance digests (`pnpm run verify`) so
  builds and CI stay browser-free. The SVG scanner enforces a positive,
  fail-closed inert subset (listed elements only, no namespace prefix, handler,
  non-fragment `href`/`url()` in any quoting or character-reference spelling,
  CSS escape, DOCTYPE or CDATA; `<style>` text is checked whole so no comment
  or element can split a token such as `<s:script>`, a single-quoted link, or a
  comment-split `@import`), and checks every expected instance per variant
  build — order, `alt`, caption, description, local emitted asset, no inline
  `<svg>`, and no fenced `mermaid` block.
- **Per-variant, not only cross-variant.** `compareVariantBuilds` reads visible
  text, so an `alt`-only divergence passes it; the per-variant check catches
  it, and the generic "every component prop is rendered as text" rule skips
  `src` and `alt` because the diagram check reads them as attributes.
- **Feeds: documented, not built.** `examples/project-site` has no feed and
  gains none. A diagram's `<figure>`, `<img src alt>` and `<figcaption>` are in
  the base allow-list, and the feed already absolutises a local `img` `src`
  (`packages/engine/test/surfaces.test.mjs`, "a feed item may link anywhere but
  may not fetch from anywhere"). `aria-describedby` on `<img>` is an
  extension a consumer may add (`aria-*` is inert); nothing is widened.
- **What the checks do not prove:** how a diagram looks. Mermaid sizes label
  boxes with the sandbox browser's fonts (recorded in the manifest); inside an
  `<img>` the reader's fonts draw the text, so a long label can overflow.

Compatibility: the published artifact is unchanged —
`packages/engine` is untouched, and no export, `verify` verdict, peer or
`engines` floor moved — so this recipe is in no compatibility class and needs no release. Mermaid is
not a dependency of the fixture or the tutorial; it exists only in the sandbox
job. The recipe works with `0.2.2` as published.

**Reversed: the
diagram generator is Typst, built offline, and the Mermaid sandbox route is
removed.** The delivery half stands unchanged: a diagram is a committed
static SVG under `public/diagrams/`, shown as an `<img>` inside
`<figure data-component="Diagram">`, never inline, with its accessible name and
description in HTML and its text fallback in `/llms-full.txt`; the inert-SVG
scanner (`svgAssetFindings`, `SVG_ELEMENTS`) and the feed sanitiser are
unchanged, with their negative controls. The earlier generation decision —
the bullet "Mermaid runs once, out of band, in the remote browser sandbox", the
sandbox half of the offline gate ("in CI, invalid Mermaid is caught only as
stale provenance … enforced by merge-request review"), and the font caveat in
"what the checks do not prove" — is superseded, and kept above as the reasoning
it was. Why it was reversed:

- **One engine for every figure kind, and it runs in the build environment.**
  Mermaid needs a browser engine for text measurement in every real renderer,
  which is why it was confined to a sandbox and why CI could not regenerate or
  validate it. Typst is one static binary that renders node-edge diagrams
  (`fletcher`), automatic graph layout and state machines (`diagraph`,
  Graphviz as a WebAssembly plugin with Typst-typeset labels), charts
  (`cetz-plot`) and technical figures with formulas (`cetz`), from one
  `theme.typ`, so the figures share a font, palette and strokes. A
  multi-engine stack rendered every kind but did not look consistent (owner
  decision, 2026-10-16).
- **The whole input closure is declared, so CI can rebuild instead of trusting
  a recorded run.** `figures/lock.json` fixes the binary per platform (archive
  and binary SHA-256), every vendored package including the transitive ones
  and the Graphviz WebAssembly (tree SHA-256), and the fonts (SHA-256).
  Bootstrap is the only network step and verifies both digests; the compile
  runs with `--ignore-system-fonts`, the vendored font and package paths, and
  every proxy pointed at a closed port, so a missing input is a refused
  download, never a silent fetch. Two builds in fresh copies are
  byte-identical, and `check:project-site` requires it, against the committed
  files. The provenance records the binary, flags, package and font digests,
  the theme, the flattener and each source and output, and `pnpm run verify`
  reports any of them changed since the build as stale provenance. The rule
  that "a regeneration carries fresh sandbox evidence" is gone with the
  sandbox: the evidence is the rebuild.
- **Typst's SVG is flattened, then scanned by the unchanged scanner.** Typst
  writes `xlink`/`h5` namespaces, glyphs as `<symbol>` + `<use>`, and, for
  `diagraph`, the Graphviz drawing as a base64 `data:` SVG `<image>` under a
  `<clipPath>` — all outside the positive subset. A fixed, fail-closed rewrite
  (`scripts/flatten-svg.mjs`, pinned by its SHA-256 in the provenance) inlines
  glyphs and the embedded SVG and drops only a clip that is exactly the image's
  box; anything else is an error. Its visual equivalence is a test with a
  pinned definition (`@resvg/resvg-js` 2.6.2, width 1000, a pixel changes when
  the summed RGB difference exceeds 24): 0 changed pixels for `fletcher`,
  `cetz-plot` and `cetz`, at most 2.5 % for `diagraph` (its Graphviz layer stops
  being an intermediate bitmap, so its anti-aliasing changes), plus label,
  geometry and clipping controls that hold whatever the margin.
- **What the checks still do not prove:** that a figure says what its author
  meant. Unlike Mermaid's, its text is outlined glyphs drawn from the vendored
  font, so the reader's fonts no longer change it.

Compatibility: the published artifact is unchanged — `packages/engine` is
untouched, and no export, `verify` verdict, peer or `engines` floor moved — so
This recipe is in no compatibility class and needs no release. Typst is not a dependency of the
package, the fixture's build or the tutorial's build; the site builds from the
committed figures without it.

**Local document images are Astro's asset route, checked by the consumer —
with the decorative declaration in the consumer's list, not in the HTML.** manifold already
types a post's hero image as Astro's `ImageMetadata` and refuses `heroImage`
without `heroAlt`. The fixture proves the document-site recipe for images in the body,
in `examples/project-site`, without changing `packages/engine`. Stated as
decisions:

- **The asset route, not `public/`.** A document image is a file beside its
  content (`src/content/**/images/`), referenced by Markdown image syntax or
  imported in `.mdx` and passed to a `<Figure src={…} alt caption />`
  component that each variant renders around Astro's `<Image>`. Astro then
  hashes it into `_astro/`, writes its intrinsic `width`/`height`, and stops
  the build on a missing file (`ImageNotFound`). `sharp`, Astro's default image
  service and only its *optional* dependency, becomes an exact pin of the
  fixture and the tutorial, so the build has an explicit image dependency.
  Diagrams stay under `public/`: a generated diagram is held to
  committed bytes and provenance, which hashing and conversion would break.
- **A content file may import a local image file, and nothing else.** The
  fixture's rule was "content imports nothing", so content never names a
  template. A figure's file must be imported to reach the asset pipeline from
  MDX, so the rule narrows to its purpose: an `import x from './…png|svg|…'`
  inside `src/content/` is allowed; a component, module or export is not
  (`scripts/test/packed-consumer.test.mjs`).
- **Missing alt and decorative alt are told apart by the consumer's expected
  list.** In HTML both are `alt=""`. The fixture's `IMAGES` list marks each
  image informative (with its `alt`) or `decorative: true`, exclusively; the
  check reports `alt=""` on an informative entry as missing alt text, any
  unlisted image as unexpected, and requires the raw source to read `![](…)`
  exactly where the list says decorative. A figure is never decorative, and
  needs non-empty `alt` and `caption`, neither standing in for the other: the
  variants' shared `figureWords` stops the build otherwise. This is the
  the open question on local images, answered in the list rather than
  in a source marker, because Markdown has no attribute to carry one.
- **An SVG image is an `<img>`, never inline markup.** Astro can render an
  imported `.svg` as a component, which inlines it. The recipe passes the
  import to `<Figure>` instead, and the diagram check's `inline` guard (now
  worded for any SVG) reports an inline `<svg>` in authored content. SVG image
  files are held to the same inert subset as diagrams (`svgAssetFindings`).
- **`srcset` is supported per variant, and every candidate is validated.**
  Harbor offers a raster figure at 480 and 960 pixels (`widths`, `sizes`);
  ledger and every Markdown image have one `src` (no global `image.layout`).
  The check requires each candidate to be emitted from the listed file (as
  `src` is, so a swapped candidate cannot pass), each `w` descriptor to equal
  that file's intrinsic width, every candidate to keep the ratio, and `sizes`
  with `w` descriptors; `width`/`height` must keep the file's ratio to the
  pixel. **Feeds drop `srcset` on purpose** (`feedSanitiserPolicy`,
  `packages/engine/src/render.ts`): the candidates are site-relative, so a feed
  item keeps one absolute `src`. Unchanged; the fixture has no feed.
- **Machine surfaces keep the author's reference and words.** A Markdown
  image reaches the raw source and `/llms-full.txt` verbatim — its reference is
  the authored, content-relative path, not a site URL. A figure's raw `.mdx`
  keeps its import and literal `alt`/`caption`; `/llms-full.txt` carries the
  registry fallback `[figure: caption] alt`, and manifold's flattening already
  refuses a fallback that reads the expression-valued `src`.
- **Per-variant, as for diagrams.** `compareVariantBuilds` reads visible text
  and skips `_astro/`, so an alt-only divergence and a missing asset both pass
  it; each variant's own check catches them (negative controls in
  `scripts/check-project-site.mjs`).
- **No core change.** Every invariant here is either Astro's (file existence,
  `<Image>` alt presence, intrinsic size) or the consumer's policy (which
  images a page has, which are decorative, which variants offer `srcset`).
  Nothing reusable was found missing from manifold.

Compatibility: the published artifact is unchanged —
`packages/engine` is untouched, and no export, `verify` verdict, peer or
`engines` floor moved — so this recipe is in no compatibility class and needs no release. `sharp` is a
pin of the fixture and the tutorial, not of manifold. The recipe works with
`0.2.2` as published.

**The `htmlparser2` pin is manifold's own parser, not a shared one — and the
claim that it was shared did not survive being checked.** Until 0.2.0 the
manifest said manifold takes the parser directly *because* `sanitize-html` uses
it, "so the feed's checks and the feed's sanitiser agree about what the document
is". The code does not work that way. Every comparison manifold makes runs
**manifold's own parser on both sides**:

```js
const expected  = componentRegions(rendered);   // manifold's parser
const survivors = componentRegions(sanitised);  // manifold's parser
```

`sanitize-html` produces the sanitised string and then takes no part in any
verdict. The same holds for the other importer: `verify.ts` reads page markup
and feed XML with manifold's own parser and never touches the sanitiser at all.
This was settled empirically, not by argument: with the sanitiser
forced onto `htmlparser2@10.1.0` while manifold stayed on `12.0.0` — different
**majors**, a worse split than any drift the old rule guarded — surfaces (33),
transform (11), verify (5), content-policy, metadata and public-api all passed
unchanged, and `check:consumers` reported 0 findings end to end.

What the pin still owes is **dependency hygiene**: it must stay inside the range
`sanitize-html` declares, so the two requirements **overlap**. Overlapping
requirements let the resolver deduplicate where its topology allows. The pin
prevents a constraint that would force the sanitiser and manifold onto incompatible parser versions. They do
not *produce* one copy — see the paragraph below, which is the same statement
from the other side. The constraint is also the earliest signal that upstream
moved its own requirement, which is what happened at 2.17.6 when the range went
`^10.1.0` → `^12.0.0`.
`packages/engine/test/packaging.test.mjs` asserts it from the two **manifests**,
so it holds in a consumer's tree and not only in this one, and separately
observes that this repository's install did in fact deduplicate to one copy.

**Manifold does not promise one physical parser instance**, and a reader should
not infer it. These are ordinary `dependencies`. In the historical npm proof, a
consumer that already has its own `htmlparser2` gets a private copy under each
of `@maquinista-dev/manifold` and `sanitize-html`, verified by packing the 0.2.0
build into exactly such a consumer. Nothing depends on it not doing that.

Rejected: keeping all six as `dependencies`. It works today only because the
npm-workspace symlink gives the whole tree one Astro. Across repositories the
consumer's install would place a second Astro under manifold, and the first
symptom would be a content-collection schema that rejects a valid post — a long
way from the cause.

### Archive distribution

New manifold versions are prepared as installable, versioned release archives
for GitHub Releases. The package remains MIT-licensed. Both workspace and
package manifests declare `private: true`, and there is no npm registry upload
path. GitHub Sync handles the public source snapshot separately from the
installable archive. Preparation grants no public write, tag or publication
authority.

The actual `.tgz` is the artifact of record. `scripts/lib/package-archive.mjs`
checks the files, expected exports and version, all ten entrypoints, all
source and declaration maps and their source targets, generated consumer
pins and package license. It derives the file inventory, byte length,
SHA-512 integrity and SHA-256 digest from the archive itself. The package
build precedes packing so `dist/` is current. The packed consumer, guide
and strict resolution gates use that same bundle in CI and in
`pnpm run check:all`. Consumer lockfile integrity must agree with the packed
bytes. The archive tests exercise altered bytes, missing entries, a version
mismatch and pnpm's private-package refusal offline.

A future release attaches only the CI archive and checksums verified on the
exact protected tag and revision. The retention record binds the verified
archive to the protected-tag job. The authorized owner confirms both the
legacy and GitHub version namespaces are clear and verifies an independent
download before recording completion. Published GitHub release assets are
immutable. Correct them with a successor version or a consumer pin revert,
and preserve the existing asset URL. An owner can deprecate a bad legacy
registry version and consumers can revert their pins. Preserve every
previous archive. See [the release procedure](DEPLOYMENT.md).

### Historical registry publication

**Policy reversal, 2026-12-09.** Distribution moved from a retired private
registry line (`0.1.0`–`0.4.0`) to verified archives on GitHub Releases under
MIT. Existing versions in the retired private registry line remain immutable
and reserved so pinned consumers are not broken. The `@maquinista-dev` scope on
npmjs.com remains defensively reserved and publishes no Manifold packages.

Release tarballs preserve the built package boundary without registry
publication: `pnpm-lock.yaml` records SHA-512 integrity for the release archive
and checks the archived bytes against it. New releases check legacy version
occupancy read-only so no retired version number is ever reused.

### Versioning and compatibility

**The manifest literal is the version of record.** Node package managers require it, and ci-cd's
tag-derived-version recipe explicitly excludes Node
(releases.md),
so the tag must equal the manifest version. The protected-tag archive job
asserts `v<manifest version> == $CI_COMMIT_TAG` and fails closed.

First publication is `0.1.0`. Every change is in exactly one of three classes,
and each class maps to one component before and after `1.0.0`:

| Class | What it is | Pre-1.0 (`0.y.z`) | Post-1.0 |
|---|---|---|---|
| **Incompatible** | (1) a public-subpath contract change a conforming consumer must adapt to — a removed or renamed export, a narrowed type; (2) a `verify` check whose verdict changes over an unchanged conforming consumer build; (3) **any change to an install-time compatibility constraint or published support declaration** — an exact peer constraint bumped, widened or narrowed, or an `engines` floor newly declared or tightened | `y` | major |
| **Additive** | a new export, a new optional field, a new `verify` check a conforming consumer already passes | `z` | minor |
| **Corrective** | a fix that changes no conforming consumer's build, an internal refactor, documentation | `z` | patch |

The third incompatible case is the one that surprises people, and it is stated
as a **category rather than a field**: what makes a change incompatible here is
that it moves an **install-time compatibility constraint or a published support
declaration**, whatever the API did. An exact peer pin is one. `engines` is
another. Its release note names the pin or the floor the consumer must move.

It was previously written as "any change to an exact peer constraint", which
enumerated one field and invited the question of whether anything else counted —
`engines` was argued both ways
precisely because the table
named peers and the *reasoning* generalised.

**It is deliberately not phrased as "any change that rejects at install time",**
which was the first attempt and is wrong in both directions. *Widening* an exact
peer admits versions rather than rejecting anyone, yet stays incompatible —
because a consumer's lockfile and its own peer declaration are built against the
constraint, not against whether today's install happens to fail. And a newly
declared `engines` floor may reject nobody: a conforming consumer of this package
already installs the exact `astro` peer, which declares the same Node floor
itself (`7.2.0` and `7.3.2` both declared
`>=22.12.0`; `7.4.1` raised Astro's floor to `>=22.22.0` and
manifold's with it), so on Node 20 with `engine-strict` that install already stops —
naming Astro rather than manifold (verified, npm 10.8.2). The class is about
what the *contract* says, not about which package the error happens to name.

**Engine enforcement depends on the consumer configuration.** The supported
pnpm configuration sets `engineStrict: true` and stops on an unsupported
Node. A published `engines` declaration remains part of the compatibility
contract across package managers and configurations.

**Tooling migration, 2026-12-09.** The workspace and proofs now run under
pnpm 12.28.0. The package still declares the same three exact peers, runtime
dependency pins and Node floor. The workspace tooling pin is absent from
the packaged manifest. Archive distribution changes the supported acquisition
path for future releases, which is handled separately from this tooling
change under the incompatible pre-1.0 class.

**The release note is [CHANGELOG.md](../CHANGELOG.md)**, committed in the same
merge request as the version bump, one entry per version, each naming its class
from the table above. The class is the load-bearing part: pre-1.0 the number
cannot carry it.

Pre-1.0 the additive and corrective classes deliberately share `z`; the split
into minor and patch begins at `1.0.0`. Worked examples, which are the section's
acceptance:

| Change | Pre-1.0 | Post-1.0 |
|---|---|---|
| A sanitiser hardening that newly rejects feed HTML a consumer was shipping — a `verify` verdict changes | `0.1.0 → 0.2.0` | `1.0.0 → 2.0.0` |
| `astro` peer moved `7.2.0 → 7.3.0`, no API change | `0.2.0 → 0.3.0` | `1.1.1 → 2.0.0` |
| A new `surfaces` export; every existing consumer builds unchanged | `0.3.0 → 0.3.1` | `1.0.0 → 1.1.0` |
| A metadata fix that changes no conforming consumer's build | `0.3.1 → 0.3.2` | `1.1.0 → 1.1.1` |

The third and fourth rows are the rule's sharp edge, and they are meant to look
alike: **pre-1.0 an additive change and a corrective fix are both a `z` bump and
are indistinguishable from the version alone**. Only the release note separates
them. A reader who expects `0.3.0 → 0.4.0` for a new export has silently applied
the post-1.0 minor rule before `1.0.0`, which is exactly the mistake this table
exists to catch — `y` is reserved for incompatible changes until `1.0.0`.

The consumer's conformance harness — `@maquinista-dev/manifold/verify` run over
the consumer's own build — is the compatibility oracle on the consumer side. A
consumer that passes it before an upgrade and fails after has found an
incompatible change, whatever the version number claimed.

### Repository topology

manifold keeps the **nested layout** the code arrived with: `packages/engine` is
the publishable unit, `examples/tidepool` a sibling workspace, `docs/` and
`scripts/check-consumers.mjs` at the same paths. A **private** root manifest owns
the workspaces and the scripts.

Rejected: hoisting the package to the repository root. Same paths keep `git log`
and `git blame` working without `--follow`; the packaged manifest keeps its own boundary from the workspace root,
and the in-repo consumer proof stays a sibling workspace,
which is what keeps `check:consumers` meaningful.

**`examples/project-site` is a standalone consumer**. The root
`pnpm-workspace.yaml` admits only `packages/engine` and `examples/tidepool`.
The site runner copies the fixture outside the repository, refuses workspace
and module-directory ancestors, and writes a local archive reference. The
scope points to an unreachable registry during the proof. A standalone config
and fresh proof-owned store prevent inherited resolution settings.

The runner checks the lock graph, archive version and SHA-512, and resolves
and imports all five public exports from realpaths inside the installed
package. It checks that manifold and its consumer share the same physical
`astro`, `@mdx-js/mdx` and `remark-math` module entries. Both presentation
variants then execute type checking, a site build and the consumer's
conformance script. Existing controls remove a declared dependency and a
packed export. The executable manual uses the same runner.

> **Nomenclature, and the one deliberate exception.** The product is
> **manifold**: that is its name in the package, the scripts (`build:manifold`,
> `check:manifold`), the README, and this document. "Engine" survives only as a
> common noun for the *kind* of thing it is.
>
> **`packages/engine` keeps its path anyway, on purpose.** That is the path the
> code was imported at, and keeping it is precisely what makes `git log` and
> `git blame` reach the whole pre-import history there without `--follow`.
> Renaming the directory to match the package would spend that on cosmetics.
> This is stated here so the next reader does not "fix" it.

**Lockstep invariant.** Tidepool declares `workspace:<exact version>`. The
resolver requires that version locally. A control asks for an unavailable
workspace version and requires the resolver's workspace-version refusal.
Under the former npm workspace setup an out-of-date exact pin could fall back
to the registry and quietly test an older package. The explicit workspace
protocol introduced on 2026-12-09 removes that path.

The standalone site, strict fixture and tutorial pin the exact package version
in their manifests. The runner checks that pin before rewriting it to the
verified tarball. A version bump moves the package manifest, fixture and
tutorial pins, and the generated lock and pin contract together.

### Consumer resolution gate

The consumer resolution gate resolves the candidate with exact pins before a
release decision. When Astro moved from 7.2.0 to 7.3.2, its
`@astrojs/markdown-remark` peer changed from exact 7.2.2 to ^7.3.0. A consumer
holding 7.2.2 would have failed even when the integration proof was green.

**D1 — obligations come from the locked selection.** For each exact manifold
peer, the `packages/engine` importer selects a pnpm snapshot. Its package
metadata supplies `peerDependencies` and `peerDependenciesMeta`. This records
direct obligations of the peers. Resolution checks deeper constraints.

**D2 — the contract is generated, committed and shipped.**
`packages/engine/consumer-pins.json` records `manifold`, `resolver`, `peers`,
`obligations` and `proven`. Obligations identify the constraint and declaring
package. An optional obligation permits absence and still constrains the
version if present. The strict fixture supplies the exact non-peer `proven`
pins. Run `node scripts/required-consumer-pins.mjs --write` after moving a
peer, the lock or the fixture. `check:manifold` refuses stale generated pins.
The manual's retrieval step reads the contract from an exact-version tarball.

**D3 — repository-owned fixtures.** The gate reads no downstream repository.
A downstream pin move would otherwise change the result without any change
to manifold. Historically the actionable cases were an npm `ERESOLVE`
on Astro's markdown peer and a logically invalid lock for an older downstream
MDX integration. The gate checks the maintained exact-pin recipe. Each
consumer tests its own upgrade with the candidate sequence.

**D4 — strict fixture.** `examples/strict-consumer` pins the packed version,
every exact peer, one version inside every obligation and its companion
integrations. The upgrading chapter quotes those pins. The standalone
configuration prevents implicit workspace peer supply.

**D5 — declared resolver, lock-only install.** From 2026-12-09 the gate uses
`pnpm@12.28.0`, declared at the root and in each standalone proof. It copies
the resolution fields and the standalone pnpm configuration for the strict
fixture, the project site and the tutorial. It resolves with
`pnpm install --lockfile-only --no-frozen-lockfile` against the verified
tarball, then checks the generated lock. Lock-only mode leaves no
`node_modules`. Previously the gate used npm@10.9.7 via its version-explicit
launcher. Its second command examined npm's lock-only listing because install
could exit successfully with an invalid peer placement.

**D6 — strict resolution and an independent lock verdict.** The current gate
checks that importer specs match, references resolve to existing snapshots,
and each reachable peer edge satisfies the package's locked metadata.
Packages may appear at separate versions if their constraints are met.
`pnpm list` is a listing, so the gate reads the lock structure directly. The
controls require a live peer refusal for a wrong `@mdx-js/mdx` pin, a validator
failure for a broken locked peer edge, and successful nested versions in a
real resolved lock. The report names the relevant package and constraint.

**Resolver configuration.** The workspace and the standalone projects enforce
`strictPeerDependencies: true`, `autoInstallPeers: false`,
`resolvePeersFromWorkspaceRoot: false`, `engineStrict: true`,
`enablePrePostScripts: true`, `nodeLinker: isolated`, `hoist: false` and
`strictDepBuilds: true`. Preserve the reviewed `allowBuilds` list when the
graph changes. It is empty for this migration. Locked Sharp 0.35.5 in the
site manifest and transitive 0.35.6 in the workspace use optional prebuilt
`@img` packages and declare no install lifecycle. Astro's resolved Vite
uses the prebuilt Rolldown binding. The pnpm graph has no esbuild package.
The site image and workspace build checks exercise the selected native
binaries. A frozen install uses the generated lock with the same config.

### Canonical document paths

One path per document, so no two places claim to be the contract:

| Document | Path | Purpose |
|---|---|---|
| Contract | `docs/SPECS.md` | Architecture, boundaries, versioning, and distribution contract |
| Consumer manual | `docs/manual/README.md` | Executed getting-started tutorial, content, design, theme authoring, standards, publishing, upgrading, and dated-posts chapters |
| Legacy guide entrypoint | `docs/INTEGRATION.md` | Short compatibility pointer mapping legacy section anchors to `docs/manual/` |
| Release runbook | `docs/DEPLOYMENT.md` | Archive verification and owner release procedure (paired with `specs/Publication.tla`) |
| Reference | `docs/reference/README.md` | Per-subpath API reference with type-checked examples |
| Documentation index | `docs/README.md` | Top-level index of `docs/` |
| Decision index | `docs/design/README.md` | Index of architecture and distribution decisions |
| Package readme | `packages/engine/README.md` | Package front door shipped inside the release archive |

`docs/INTEGRATION.md` stays short and preserves its legacy section anchors so
existing links land next to a pointer into `docs/manual/` rather than a missing
page. `pnpm run check:guide` verifies that every relative link and anchor
across `docs/` resolves cleanly.

The [File classification](#file-classification) and
[Check classification](#check-classification) tables earlier in this document
are kept as labelled worked examples of how one real consumer splits
manifold-owned contract checks from site-owned policy and presentation.

### Release preparation and completion

Ordinary pipelines build and test archives. Every blocking check must pass
in the protected tag pipeline before the verified bundle can be retained
for a future release. The protected tag must point at the reviewed commit
and match the archived and checkout versions. Legacy version evidence
includes every exact registry record, independent of its status. A known
legacy version remains reserved. Missing or ambiguous authoritative
evidence prevents release.

Authorization gates both tag creation and public attachment. The owner
must record the decision for the repository, source and version. The
protected tag is created only after that decision. The public tag must
identify the approved exported source corresponding to the source commit.
The owner verifies that no GitHub release already occupies the version,
including drafts, before initiating the release. An interrupted attempt
can resume only its own draft and must preserve every existing asset.

The release completes after a fresh, independent download matches the CI
archive's exact bytes and checksum files. An authorized downstream pin change
completes after the consumer's separate merge. [The release runbook](DEPLOYMENT.md)
names the procedure. `specs/Publication.tla` defines the transitions and
verified properties, including the separation of ordinary test archives
from the protected-tag bundle.

---

## Compatibility and non-goals

### Observable outputs that must not change

Refactors and corrective releases change where code lives or fix bugs without
altering the observable outputs of a conforming consumer build: HTML pages,
feeds, raw `.md`/`.mdx` sources, `llms.txt`, `llms-full.txt`, `robots.txt`, and
sitemaps remain byte-stable across corrective releases (asset content-hash
segments excepted). Any change that alters a conforming consumer's outputs or
causes a previously passing `verify` check to fail is an **Incompatible**
release under [Versioning and compatibility](#versioning-and-compatibility).

### Non-goals

Binding on manifold:

- Not a CMS, and not a mandatory theme system (packaged themes are optional).
- No redesign of any consumer, and no hosted service or deployment runtime.
- No hidden generated application code behind ordinary Astro composition.

---

## Using this contract

A fresh implementer picking up any change here should be able to:

1. **Place a responsibility** — find it in the
   [file classification](#file-classification), or, for something new, argue its
   division from the [diagram](#the-divisions-at-a-glance) and the
   [mental model](#the-mental-model-three-divisions-one-composition-root), plus
   its dual-classification if it is both a manifold contract and a project
   input.
2. **Check a dependency is legal** — read it off the edge table in
   [Dependency direction](#dependency-direction): the core imports no project
   value and no renderer; a **machine** renderer imports no other renderer, while
   presentation may compose within itself (a layout imports a component); the
   composition root imports everything; and delivery's runtime layer sees only
   `dist/` (its production layer is what builds `dist/` from source).
3. **Verify observable output stability** — run `pnpm run check:all` to prove
   unit, conformance, archive, packed-consumer, executable-guide, pin-resolution,
   and formal-spec checks all pass without regressing conforming consumer outputs.
4. **Check package identity, distribution, and versioning** — read it off
   [Distribution and repository boundary](#distribution-and-repository-boundary):
   [package identity](#package-identity) names the package,
   [Archive distribution](#archive-distribution) defines the release boundary,
   and the three-class table in
   [Versioning and compatibility](#versioning-and-compatibility) assigns the
   version.

When a decision here proves wrong, change it here in the same merge request that
acts on it, and record the change rather than deleting the old reasoning. A
contract that lives only in a merge request is a contract nobody finds in six
months.
