# examples/project-site — a packed-package consumer

A small project site for **Kestrel**, a fictional command-line backup tool: a
landing page, a guide, a nested manual, an example with a download, and the
machine surfaces. It exists to prove one thing — that an ordinary external
Astro project can build a site like this from the **published artifact** of
manifold alone — and to give the consumer manuals working files to teach from.

It is a **test and teaching fixture**. It is not a production site, not a
template generator, and not deployed. It has no CI pipeline of its own, no
deployment script, and nothing here is meant to be included by another
repository's CI.

## How this directory is wired (the workspace decision)

The root workspace includes Tidepool and manifold. A root frozen install
therefore skips this fixture. In CI:

- the fixture is only ever installed by the repository's runner, in a copy
  **outside** the repository, against a fresh `pnpm pack` tarball;
- `scripts/test/packed-consumer.test.mjs` fails if the workspace configuration admits
  it again.

The alternative — keeping it a workspace with a lockstep pin — was rejected:
it would build, but through the workspace source and the root's hoisted
dependencies, which is exactly what this fixture exists to rule out.

## Prerequisites

| Requirement | Value | Why |
|---|---|---|
| Node | `>=22.22.0` | manifold's floor, which is Astro's (`astro@7.4.1` declares it). It also covers `manifold verify`, which imports `manifold.verify.ts` and the site's `.ts` modules with Node's built-in type stripping (22.18.0 or newer). |
| pnpm | `12.28.0` | The standalone `pnpm-workspace.yaml` enforces the runtime and peer constraints. |
| `@maquinista-dev/manifold` | `0.5.0`, exact | The version under test. The runner refuses any other pin, then points it at the tarball. |
| `astro` | `7.4.1`, exact | manifold's peer. |
| `@mdx-js/mdx` | `3.1.1`, exact | manifold's peer. |
| `remark-math` | `6.0.0`, exact | manifold's peer. |
| `@astrojs/mdx` | `8.0.1`, exact | Compiles the MDX chapters. |
| `@astrojs/markdown-remark` | `7.3.1`, exact | `astro.config.mjs` imports its `unified` processor, the route mathematics needs. |
| `rehype-katex` | `7.0.1`, exact | Typesets each formula at build time, into KaTeX HTML plus MathML. |
| `katex` | `0.16.47`, exact | The stylesheet and fonts the typeset formulas need, bundled into `_astro/`; these are the assets the math build and verifier exercise. |
| `sharp` | `0.35.5`, exact | Astro's default image service: reads each local image's size and writes the resized files a figure's `srcset` offers. Astro lists it only as optional, so the site declares it. |
| `@astrojs/sitemap` | `3.7.3`, exact | Writes `sitemap-index.xml`, which `/robots.txt` names. |
| `@astrojs/check`, `typescript` | `0.9.10`, `5.9.3` | `pnpm run check`. Astro does not install them for you. |
These pins match the `manifold init --math` manifest plus explicit `sharp` in
[getting started](../../docs/manual/getting-started.md#2-create-the-project-and-its-pnpm-configuration).
`pnpm run check:guide` and `pnpm run check:consumer-pins` hold the manifests in
agreement. The runner checks the reachable lock graph and archive integrity,
then proves the package exports and three shared peer instances through realpaths.

**Registry access.** Building *this fixture* needs no credentials: manifold
comes from the verified release archive, and everything else from the public
npm registry. Installing `@maquinista-dev/manifold` by package name from npmjs
is unsupported.
Never commit a token.

## Run it

From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm run check:project-site
```

That packs manifold, builds both variants in temporary copies outside the
repository, compares them, and runs the negative controls. Add `--keep`
(`node scripts/check-project-site.mjs --keep`) to keep the temporary directory
and look at the builds.

To inspect one variant, run the check with `--keep`, then enter the temporary
copy it prints. Each copy has its own isolated install and lockfile.

Your own site's CI runs the same sequence — `pnpm install --frozen-lockfile`, `pnpm run check`,
`pnpm run build`, then your conformance script — and keeps `dist/`. The consumer
manual carries a provider-neutral sequence and
[one illustrative GitHub Actions recipe](../../docs/manual/publishing.md#an-illustrative-github-actions-recipe);
this repository ships no CI component for it.

## Two presentation variants

`PROJECT_SITE_VARIANT` chooses one at build time (default `ledger`):

| Variant | Look | Navigation |
|---|---|---|
| `harbor` | dark, Inter and JetBrains Mono (self-hosted), sidebar beside the page | sidebar tree, contents in a right rail on wide screens (inline below 1280px), previous and next pager |
| `ledger` | light paper, Source Serif 4 and IBM Plex Mono (self-hosted), one column | breadcrumb running head, numbered contents, previous and next pager, index at the foot |

`astro.config.mjs` passes `entry: \`./src/manifold.${variant}.ts\`` to
`manifoldDocs` (`@maquinista-dev/manifold/astro`), so only that theme's
components, fonts, and stylesheet from `@maquinista-dev/manifold/themes/<name>/*`
enter the build. Both themes implement the shared prop contract in
`@maquinista-dev/manifold/themes`, and both receive the same data built by
`createDocumentPageProps` / `createLandingProps` from `src/manifold-base.ts`.
The runner checks the result: the same files, URLs, `<head>`
metadata, heading ids and content/navigation link targets in both builds
(excluding non-heading layout-chrome jump anchors outside
`<article data-authored-content>`); the same **words** in
each page's `<article data-authored-content>` (markup may differ, text may
not — this is what holds a variant's `Note` to the author's text);
byte-identical machine surfaces, sources and downloads; and different HTML and
CSS.

## The site prefix

`PROJECT_SITE_BASE` chooses where under the origin the site is served (default
`/`, the domain root). `src/site.ts` reads it once, normalised with manifold's
`normalizeBase`, into `SITE.base`; `astro.config.mjs` sets Astro's `base` from
the same value and `src/catalog.ts` passes it to the catalog, so the build, the
catalog and the machine surfaces cannot disagree.

```bash
PROJECT_SITE_BASE=/kestrel pnpm run build
PROJECT_SITE_BASE=/kestrel pnpm run verify
```

`dist/` has the same files either way, except that a hashed build asset
(`_astro/`) can take another name, because the prefix is in its bytes or its
hash; the host mounts `dist/` at the prefix and owns the redirect from
`/kestrel` to `/kestrel/`. `pnpm run check:project-site` builds both variants at
the root and at `/kestrel` and checks this. Astro 7.4.1 serves a
prefix correctly only when it holds no percent-escape, so a prefix such as
`/a%25b`, `/caf%C3%A9` or `/a%24b` (the canonical `/a$b`) is refused at build
time, naming the reason: manifold's `normalizeBase` refuses it first,
and `astroBase` in `astro.config.mjs` keeps its own guard behind that. Only URLs change: every page
href, the canonical link, the JSON-LD, `llms.txt`, `llms-full.txt`,
`robots.txt` and the sitemap carry the prefix. Data stays prefix-free — the
catalog's paths, `src/landing.ts`, the `related:` entries — and every template
writes an href through `siteHref` (`src/site.ts`), never a literal `/`. A
served raw source (`.md`, `.mdx`) is the author's text, so a `<Diagram src>`
in it keeps the prefix-free path the author wrote. `pnpm run verify` must run
with the same `PROJECT_SITE_BASE` as the build it checks.

`guides/quick-start` carries one page-relative `related:` entry
(`../../manual/getting-started/installing/`). The layout renders it as written,
and `pnpm run verify` forwards it with the page it is on, so manifold resolves
it against that page's prefixed URL.

**Editing content never touches a template.** Adding a manual chapter is a new
file under `src/content/manual/` and one line in `src/navigation.ts`. Content
files import no component and no code; the MDX components `<Note>`,
`<Diagram>` and `<Figure>` are supplied by each variant through
`<Content components={{ Note, Diagram, Figure }} />`. The one thing a content
file may import is a local image file, for `<Figure src={…}>`
([Images](#images)); `scripts/test/packed-consumer.test.mjs` refuses any other
import.

## Images

A **local document image** is a file beside the content that uses it
(`src/content/**/images/`), not under `public/`. That is Astro's asset route:
the build resolves the file, hashes it into `_astro/`, writes its intrinsic
`width` and `height` onto the `<img>`, and **fails** on a reference to a file
that does not exist (`ImageNotFound`). Nothing is fetched from another origin,
and the page runs no script for it. Two ways to place one:

- **A Markdown image**, `![alt](./images/doctor-output.png)`, in a `.md` or
  `.mdx` document (`installing.md` has a PNG and an SVG). Astro converts a
  raster file to WebP and copies an SVG file as it is.
- **A figure**, `<Figure src={image} alt="…" caption="…" />`, in an `.mdx`
  document that imports `image` from the file (`storage.mdx` has a PNG chart
  and the same SVG again). Each variant renders `<figure data-component="Figure">`
  around Astro's `<Image>`, with a `<figcaption>`.

**Alt text, captions and decorative images.** An informative image needs
non-empty alt text. A figure is always informative, and `alt` and `caption` are
both required: `figureWords` in `@maquinista-dev/manifold/themes` stops the build when
either is missing or blank, and neither replaces the other. A decorative image
is a Markdown image with empty alt text, `![](./images/rule.svg)`. But a
mistaken `![](x.png)` is the same `alt=""` in HTML, so the page alone cannot
tell the two apart. **The `IMAGES` list in `manifold.verify.ts`
decides**: each entry is informative, with its `alt`, or `decorative: true`,
with none. An `alt=""` on an informative entry is reported as missing alt text,
an image not on the list is unexpected, and the raw source must say `![](…)`
exactly where the list says decorative.

**An SVG image is not inline SVG.** An SVG file shown through `<img>` runs no
script, fetches nothing and keeps its styles to itself, and the check still
holds it to the diagram check's inert subset. Importing an `.svg` and
rendering it as a component (`<Layout />`) inlines its markup into the page
instead; do not. Pass it to `<Figure src={…}>`, which renders an `<img>`. The
diagram check reports any inline `<svg>` in authored content.

**`srcset` is supported, per variant, and every candidate is checked.**
Harbor's `Figure` offers a raster file at 480 and 960 pixels wide
(`widths`, with `sizes`); an SVG scales by itself and gets one `src`. Ledger
uses one `src` everywhere. A Markdown image has one `src`: the site sets no
global `image.layout`, so Astro writes no `srcset` for it. When an `<img>` has
a `srcset`, the check requires every candidate to be emitted from the listed
file, each `w`
descriptor to equal that file's intrinsic width, and `sizes` to be stated — not
the `src` alone. **A feed drops `srcset` on purpose** and keeps one absolute
`src` (manifold's feed sanitiser, `packages/engine/src/render.ts`), because the
candidates are relative to the site; this fixture has no feed.

**Raw sources and `/llms-full.txt`.** A Markdown image reaches both verbatim,
`![alt](./images/x.png)`: the reference is the path as the author wrote it,
relative to the content file, not a URL on the site. A figure's raw `.mdx`
keeps the `import` of its file and both literal props; `/llms-full.txt` has
the import removed and the component replaced by its registry text fallback,
`[figure: caption] alt` (`src/lib/components.ts`). The check requires each.

**Limits.** The check reads PNG, WebP, JPEG and SVG sizes; another output
format is reported, not passed. It proves that the author's words and files
reach the reader, not that an image looks right or that its alt text is a good
description. Remote images, an image CDN, generated images and uploads are out
of scope.

## Diagrams

A diagram is a **committed static SVG** under `public/diagrams/`, placed in an
MDX document with `<Diagram src alt caption description />` and rendered by
each variant as an `<img>` inside `<figure data-component="Diagram">`. The page
ships no diagram renderer, no diagram script and nothing from another origin
(packaged theme pages emit only Manifold's canonical inline copy-code script
alongside JSON-LD; every SVG asset remains strictly inert). Three kinds of file
arrive there:

- **A plain SVG** (`public/diagrams/retention-window.svg`), written by hand.
  Nothing generates it; `pnpm run verify` checks that it is inert.
- **A Typst figure** (`figures/<name>.typ` → `public/diagrams/<name>.svg`), built
  offline by `pnpm run figures:build` from the inputs locked in `figures/lock.json`
  ([The Typst figure toolchain](#the-typst-figure-toolchain)).

**Why an image and never inline SVG.** An SVG brings its own ids and, from many
generators, a `<style>` element and `style=` attributes. Inlined into the page,
those would reach the page and any feed built from it, and manifold's feed
sanitiser refuses `style` by design; the recipe does not widen it. Inside an
`<img>` the SVG's styles stay in its own document, its ids cannot collide with
another diagram's, and nothing in it runs. So the accessible name is the `<img>`'s
`alt`, and the accessible description is a visible element its
`aria-describedby` names — the SVG's own `<title>` and `<desc>` are not exposed
through `<img>`, so they are no substitute. The component registry
(`src/lib/components.ts`) gives `/llms-full.txt` the same caption and
description, and the raw `.mdx` source keeps the `<Diagram src="…">`
reference; `diagrams/provenance.json` maps each generated file back to its
Typst source.

**Supported subset.** Diagrams appear in `.mdx` documents, through
`<Diagram>`, with all four props written as literal strings. A Markdown image
or a fenced `mermaid` block is not a diagram here: `pnpm run verify` reports a
Mermaid code block as unrendered. Generated diagrams are Typst figures of the
four kinds below.

Generated diagrams use Typst rather than a browser-dependent renderer so
every figure can be rebuilt offline and deterministically without a browser
runtime; `docs/SPECS.md` records the technical rationale.

### The Typst figure toolchain

This site uses **Typst** as its single figure engine: one static binary that renders diagrams,
state machines, charts and technical figures to SVG, with no browser and no
network.

The figures are listed in `figures/figures.json` and placed with `<Diagram>` like any
other diagram:

| Figure | Kind | Page |
|---|---|---|
| `backup-flow` | `fletcher` flow chart (the former Mermaid diagram) | `manual/getting-started/configuring` |
| `architecture` | `fletcher` node-edge diagram | `manual/reference/storage` |
| `job-states` | `diagraph` state machine (Graphviz layout, Typst labels) | `manual/getting-started/configuring` |
| `snapshot-usage` | `cetz-plot` chart | `manual/reference/storage` |
| `retention-sets` | `cetz` Euler diagram with formulas | `manual/getting-started/configuring` |

Each source starts with `#import "theme.typ": *` and `#show: figure-page`, so all
of them share the font, palette and strokes. A diagraph graph takes its colours and
line weights from the theme too: `dot-defaults` turns them into Graphviz default
attributes, so the DOT source holds only the layout.

Every input a figure compile reads is declared in `figures/lock.json` and nothing
else is consulted:

| Input | How it is fixed | Where it lives |
|---|---|---|
| Typst binary | version, per-platform release URL, archive SHA-256 and binary SHA-256 | `figures/.bin/typst`, git-ignored, installed by `pnpm run figures:bootstrap` |
| Typst packages, with their transitive imports | committed verbatim from Typst Universe; archive and tree SHA-256 per package | `figures/packages/preview/<name>/<version>/` |
| Fonts | committed DejaVu Sans files with their SHA-256; system fonts ignored | `figures/fonts/` |
| Theme | font, palette, strokes and the exact-pinned package imports | `figures/theme.typ` |

Two phases, never mixed. **Bootstrap** (`pnpm run figures:bootstrap`) is the only
network step: it downloads the release archive for this platform (Linux and macOS,
x64 and arm64) and refuses it, installing nothing, unless both the archive and the
binary inside it have the locked SHA-256. It needs `tar` with xz support. **Compile**
is offline. The flags `--ignore-system-fonts --font-path figures/fonts --package-path
figures/packages --package-cache-path figures/packages` isolate *discovery*: Typst
reads only the vendored fonts and packages. They do not forbid the network — given an
empty package path, Typst downloads into it. So the compile also refuses every fetch,
with every proxy pointed at a closed port (`HTTPS_PROXY=http://127.0.0.1:9`), and a
package that is not vendored becomes a refused download and a failed compile; and the
inputs are checked against the lock before it starts. `pnpm run figures:verify`
checks the vendored trees, the fonts, the notices and the installed binary against
the lock, offline; the repository's focused test (`scripts/test/figures.test.mjs`) does the
same for the committed inputs without a binary.

**Typst's SVG is flattened before the diagram check sees it.** Typst writes
constructs outside the inert subset above: `xmlns:xlink` and `xmlns:h5`
declarations, glyph outlines as `<symbol>` referenced by `<use xlink:href>`, and,
for a `diagraph` graph, the Graphviz drawing as an `<image>` holding a base64
`data:image/svg+xml` document under a `<clipPath>`. `flattenSvg` in
`@maquinista-dev/manifold/tools` (invoked by `manifold figures build`) is a
fixed rewrite, not a sanitiser, and the scanner (`svgAssetFindings`) stays unchanged
behind it:

| Typst writes | The flattener writes |
|---|---|
| `<symbol id>` + `<use xlink:href="#id" x y fill…>` | `<g class="typst-glyph" transform="translate(x y)" fill…>` holding the symbol's paths |
| `<image xlink:href="data:image/svg+xml;base64,…" width height>` | the decoded document as a nested `<svg x y width height viewBox preserveAspectRatio="none">`, its XML declaration and DOCTYPE removed, flattened in turn |
| `<clipPath>` + `clip-path="url(#…)"` around that image | dropped, only when it clips exactly the image's box in the same coordinates; the nested viewport clips the same box |
| `xmlns:xlink`, `xmlns:h5`, `xlink:` prefixes | dropped |
| any other `<symbol>`, `<use>`, `<image>`, `<clipPath>`, element, namespaced attribute, external `href`, non-SVG image | an error |

Whether the flattened file still draws the same figure is a test with a fixed
definition, in the repository (`scripts/lib/visual-equivalence.mjs`): the pinned
rasterizer `@resvg/resvg-js` 2.6.2, white background, 1000 pixels wide, the vendored
fonts only; a pixel is changed when the summed R, G and B differences exceed 24.
fletcher, cetz-plot and cetz figures must not change a pixel; a diagraph figure may
change at most 2.5 %, because its Graphviz layer stops being an intermediate bitmap
and its anti-aliasing changes. Three structural controls hold regardless of that
margin: every glyph reference is still a glyph group (labels), every nested `<svg>`
has exactly its image's box and viewBox (geometry), and no pixel outside the replaced
images' boxes changes (clipping).

**Building.** `pnpm run figures:build` checks every input against the lock (and refuses
to start otherwise), compiles each figure with the locked binary and the isolation
flags while every proxy points at a closed port, refuses a compile that warns,
flattens and scans each result, and only when every figure succeeded writes each
`public/diagrams/<name>.svg` and the `typst` section of `diagrams/provenance.json`:
the Typst version, platform and binary digest, the flags, each package's tree digest,
each font's digest, the theme's and the flattener's digests, and each figure's
source and output digests and every local file the compiler read for it (Typst's
own `--deps` list: imports, data files, the theme). A figure that reads a package
file outside the locked trees, or a file outside `figures/`, is refused. The build is deterministic: two builds in fresh copies
are byte-identical, and `pnpm run check:project-site` requires that, against the
committed files.

**What CI can know.** Every input is local, so staleness is decidable without Typst:
`pnpm run verify` (and, on its own, `pnpm run figures:check`) reports a figure whose
source or another file it read, the theme, the flattener, a locked package or font,
or the Typst version changed since the build, as **stale provenance** with the remedy `pnpm run
figures:build`. The vendored files themselves are held to the lock by
`figures:verify` and by every build.

A package's tree digest is reproducible with shell tools, from inside its directory:
`find . -type f | sed 's|^\./||' | LC_ALL=C sort | xargs sha256sum | sha256sum`.
Licenses, including the LGPL `cetz` packages and the Graphviz build inside
`diagraph`, are listed in `figures/LICENSES.md`.

## Every file, and who owns it

All of these are the example's own. Presentation themes, routes, verification and figure tooling come from `@maquinista-dev/manifold` — nothing is copied into the consumer.

| File | Role |
|---|---|
| `package.json` | Exact pins, scripts (`build`, `check`, `verify` via `manifold verify`, `figures:*` via `manifold figures`), Node floor |
| `pnpm-workspace.yaml` | Standalone strict resolver and installation settings |
| `.gitignore` | Local build output, when built in place |
| `tsconfig.json` | Astro's strict config; required for `astro check` to read manifold's exports |
| `LICENSE` | MIT for the software; CC BY 4.0 for the writing |
| `README.md` | This file |
| `astro.config.mjs` | Integrations (`mdx`, `sitemap`, `manifoldDocs` from `@maquinista-dev/manifold/astro`), site origin/base, mathematics pipeline, KaTeX stylesheet, and build-time theme selection (`PROJECT_SITE_VARIANT`) |
| `manifold.verify.ts` | Conformance config (`ManifoldVerifyConfig`) for `manifold verify`: catalog, navigation, structured references, landing copy, and strict per-page mathematics, diagram, and image expectations |
| `src/site.ts` | Identity: origin, base prefix, title, language, content licence, organization, schema types, and opted-in routes |
| `src/landing.ts` | The landing page's copy, typed against `@maquinista-dev/manifold/themes` |
| `src/schema.ts` | Frontmatter schema: manifold's `documentSchema` plus `related` |
| `src/content.config.ts` | Three document collections loaded with Astro's `glob` |
| `src/catalog.ts` | Collections, URLs, source grants, resources, reserved paths — `siteCatalog()` |
| `src/navigation.ts` | The explicit, ordered navigation tree |
| `src/lib/components.ts` | The component registry: `<Note>`'s, `<Diagram>`'s and `<Figure>`'s text fallbacks |
| `src/manifold-base.ts` | Shared `loadSite()` and `ManifoldDocsEntry` builder for both packaged themes |
| `src/manifold.harbor.ts` | Harbor entry module importing `@maquinista-dev/manifold/themes/harbor/*` |
| `src/manifold.ledger.ts` | Ledger entry module importing `@maquinista-dev/manifold/themes/ledger/*` |
| `src/content/guides/quick-start.md` | A Markdown guide |
| `src/content/manual/getting-started/installing.md` | Manual chapter (nested), with Markdown images: a PNG, an SVG, and one decorative SVG used twice |
| `src/content/manual/getting-started/images/doctor-output.png` | A raster image: the output of `kestrel doctor` |
| `src/content/manual/getting-started/images/snapshot-layout.svg` | An SVG image, used by two pages |
| `src/content/manual/getting-started/images/rule.svg` | A decorative SVG image |
| `src/content/manual/getting-started/configuring.mdx` | Manual chapter with the `<Note>` component, an external reference, and four diagrams on one page: a plain SVG and three Typst figures (a flow chart, an Euler diagram, a state machine) |
| `src/content/manual/reference/commands.md` | Manual chapter with inline and display mathematics in Markdown: quantifiers, set membership, subscripts; plus currency, escaped dollars and code that must stay text |
| `src/content/manual/reference/storage.mdx` | Manual chapter with inline and display mathematics in MDX: fractions with braces, subscripts, a sum, matrices; plus currency, escaped dollars and code that must stay text; and two `<Figure>`s, a PNG chart and the SVG from `installing.md`; and two Typst figures, an architecture diagram and a chart |
| `src/content/manual/reference/images/usage-chart.png` | A raster image: space needed by `keep` |
| `src/content/manual/reference/roadmap.md` | A draft — must never be published |
| `src/content/examples/nightly-backup.md` | An example that references the download |
| `public/downloads/kestrel.example.toml` | The downloadable sample configuration |
| `public/diagrams/retention-window.svg` | A plain SVG diagram, written by hand |
| `diagrams/provenance.json` | Written by `manifold figures build`, never edited: every input, packaged normalizer (`@maquinista-dev/manifold/tools/flatten-svg`), and output digest of the Typst figures |
| `figures/backup-flow.typ` | The fletcher flow chart: how one job runs |
| `public/diagrams/backup-flow.svg` | Built by `manifold figures build`; never edited by hand |
| `figures/figures.json` | The Typst figures this site builds: name, kind, source, output |
| `figures/architecture.typ` | The fletcher figure: Kestrel's parts |
| `figures/job-states.typ` | The diagraph figure: the states of one run |
| `figures/snapshot-usage.typ` | The cetz-plot figure: snapshots kept, day by day |
| `figures/retention-sets.typ` | The cetz figure: what `keep` keeps, as sets |
| `public/diagrams/architecture.svg` | Built by `manifold figures build`; never edited by hand |
| `public/diagrams/job-states.svg` | Built by `manifold figures build`; never edited by hand |
| `public/diagrams/snapshot-usage.svg` | Built by `manifold figures build`; never edited by hand |
| `public/diagrams/retention-sets.svg` | Built by `manifold figures build`; never edited by hand |
| `figures/lock.json` | Every figure input: the Typst binary per platform, the vendored packages and the fonts, each with its SHA-256 |
| `figures/theme.typ` | The one theme every figure imports: font, palette, strokes, exact-pinned packages |
| `figures/.gitignore` | Keeps the downloaded binary (`figures/.bin/`) out of the repository |
| `figures/LICENSES.md` | The license of every vendored input |
| `figures/packages/` | The vendored Typst packages, unmodified, one tree per locked `<name>/<version>` |
| `figures/fonts/DejaVuSans.ttf` | Vendored DejaVu Sans, unmodified |
| `figures/fonts/DejaVuSans-Bold.ttf` | Vendored DejaVu Sans Bold, unmodified |
| `figures/fonts/LICENSE` | The DejaVu fonts license, from the same release |
| `figures/licenses/GPL-3.0.txt` | The GPL text the LGPL `cetz` packages build on |
| `figures/licenses/EPL-1.0.txt` | The Eclipse Public License of the Graphviz build inside `diagraph` |
| `figures/licenses/Expat-2.7.5-COPYING.txt` | The copyright and permission notice of the libexpat build inside `diagraph` |

## What manifold provides here

| Capability | Subpath | Used in |
|---|---|---|
| `documentSchema`, `normalizeDocument`, `buildDocumentCatalog`, `buildNavigation`, `publishedDocuments` | `/content` | `src/schema.ts`, `src/catalog.ts`, `manifold.verify.ts` |
| `DocumentSchemaType`, `OrganizationIdentity` | `/metadata` | `src/site.ts` |
| `PublishingSite` | `/surfaces` | `src/site.ts` |
| `ComponentRegistry` (and the MDX flattening behind `/llms-full.txt`) | `/render` | `src/lib/components.ts` |
| `manifoldDocs`, `expectedFixedSurfaces`, `ManifoldDocsEntry` | `/astro` | `astro.config.mjs`, `src/manifold-base.ts`, `manifold.verify.ts` |
| `Landing`, packaged `ledger` and `harbor` layouts, components, styles, and self-hosted OFL fonts | `/themes`, `/themes/ledger/*`, `/themes/harbor/*` | `src/landing.ts`, `src/manifold.ledger.ts`, `src/manifold.harbor.ts` |
| `ManifoldVerifyConfig`, `manifold verify`, `manifold figures`, packaged SVG flattener & Typst provenance | `/tools`, `bin.manifold` | `manifold.verify.ts`, `package.json` |

Design, content, URLs, navigation order, the variant mechanism, the sitemap
integration and the conformance policy are the site's.

## What the proof checks, and what it does not

`pnpm run verify` (the site's own check) fails on: a published page, source or
download that was not emitted; any draft output; a navigation leaf, `related:`
entry or landing link that does not resolve to an emitted, published target
(fragments included, against the ids each page rendered); a missing fixed
surface; a machine surface that names a draft; a page without its canonical
URL or JSON-LD, or without exactly one `<article data-authored-content>`; an
MDX component prop (such as `<Note note="…">`) whose text the page does not
render; landing copy a variant failed to render; and, for mathematics, a
listed formula that is not typeset as KaTeX HTML plus MathML (or is typeset in
the wrong display mode), a formula that is not listed, an untypeset
`language-math` node, a `katex-error`, currency, escaped dollars or code that
did not stay text, a missing or remote KaTeX stylesheet, a KaTeX font that was
not emitted or comes from another origin, a client script (other than JSON-LD
or Manifold's exact canonical copy-code script) on a page with mathematics, and
a raw source or `/llms-full.txt` that lost the authored TeX;
and, for diagrams, a listed diagram that is not on its page as an `<img>` in a
`Diagram` figure (in order), a diagram that is not listed, an `<img>` without
the listed alt, a caption or `aria-describedby` description that is not the
listed one, an inline `<svg>` in authored content, a Mermaid code block, a
diagram file that was not emitted or comes from another origin, an SVG outside
the inert subset (an element not on its positive list — so any script,
`foreignObject`, link or `<use>` — a namespace prefix, an event handler, a
non-fragment `href` or `url()` however it is quoted or encoded, a CSS escape,
markup inside `<style>` (the stylesheet is checked whole, as text only), a
DOCTYPE, CDATA, or anything its XML scanner cannot read), a client script (other
than JSON-LD or Manifold's exact canonical copy-code script) on a page with
diagrams, a `/llms-full.txt` without the registry text fallback or a raw source
without the `<Diagram src>` reference, and a
Typst figure whose source, theme, flattener, locked inputs, compiler or bytes no
longer match `diagrams/provenance.json`; and, for local images, a listed image that is not on
its page (in order, as a Markdown image or a `Figure`, from the listed file —
an SVG must stay SVG), an image that is not listed, an informative image with
empty or other alt text, a decorative image with alt text or no `alt`, a
figure without exactly one `<img>` or with another caption, a `width` and
`height` missing or in another ratio than the file, a `srcset` candidate from
another file or whose `w` is not its width or whose ratio differs, a `srcset` with `w` descriptors
and no `sizes`, a `src` or candidate that was not emitted or comes from another
origin, an SVG image outside the inert subset, a client script (other than
JSON-LD or Manifold's exact canonical copy-code script) on a page with images,
and a raw source or `/llms-full.txt` that lost an image's reference or words.

The repository's runner adds: installation from the tarball only (the copy's
`.npmrc` routes `@maquinista-dev` to an unreachable registry), a valid
dependency graph, every manifold subpath resolving inside the installed
artifact, the variant comparison, and these negative controls:

| Control | Must fail at |
|---|---|
| Ledger's `Note.astro` renders other words than the author wrote | `verify`, and the variant comparison |
| `@astrojs/mdx` removed from the copy's dependencies (the repository has it) | `check` or `build` |
| `./verify` removed from the packed manifest's exports | `verify` (`ERR_PACKAGE_PATH_NOT_EXPORTED`) |
| A navigation node renamed to a document that does not exist (both variants) | `build` |
| The download a navigation leaf points at deleted (both variants) | `verify` |
| `rehype-katex` removed from the processor: formulas are parsed but not typeset | `verify` |
| A display formula deleted from `storage.mdx`: an expected formula is absent | `verify` |
| The KaTeX stylesheet import deleted from the document page | `verify` |
| A KaTeX font file deleted from the build | `verify` |
| Invalid TeX (`$\frac{1}{$`) added to `commands.md` | `verify` (`katex-error`) |
| The `markdown.processor` line removed from `astro.config.mjs`, so the build falls back to Astro's default route | `build` (the MDX formulas with braces) |
| The second of two diagrams on one page removed | `verify` (instances) |
| A diagram left as a fenced `mermaid` block instead of `<Diagram>` | `verify` (unrendered) |
| Harbor's `Diagram.astro` inlines the SVG instead of an `<img>` | `verify` (inline) |
| Ledger's `Diagram.astro` drops the `alt` — invisible to the variant comparison | `verify` (accessibility) |
| A Typst figure source edited without `figures:build` | `verify` (stale provenance) |
| The figure theme changed without `figures:build` | `verify` (stale provenance) |
| A `<script>` injected into a built Typst figure | `verify` (assets) |
| A `<script>` injected into a built SVG | `verify` (assets) |
| A namespace-qualified `<s:script>` injected into a built SVG | `verify` (assets) |
| A single-quoted external `<a href='…'>` injected into a built SVG | `verify` (assets) |
| An `@import` split by an XML comment inside a built SVG's `<style>` | `verify` (assets) |
| A generated SVG deleted from the build | `verify` (assets) |
| Alt text left out of a Markdown image (`![](…)` where the list says informative) | `verify` (accessibility: missing, not decorative) |
| A Markdown image that names a file that does not exist | `build` (`ImageNotFound`) |
| A `<Figure>` without `alt` | `build` (`figureWords`) |
| A `<Figure>` without `caption` | `build` (`figureWords`) |
| `Figure`'s text fallback removed from the component registry | `build` (not registered) |
| Ledger's `Figure.astro` uses the caption as alt text — invisible to the variant comparison | `verify` (accessibility) |
| Harbor's `Figure.astro` renders an imported SVG as a component (inline markup) | `verify` (instances, and the diagram check's inline guard) |
| A built image deleted | `verify` (assets) |
| One `srcset` candidate deleted while the `src` stays | `verify` (assets) |
| One `srcset` candidate swapped for another emitted image while the `src` stays | `verify` (instances) |

Before the variants, the runner proves the Typst figures against the real compiler
(`scripts/lib/figure-acceptance.mjs`): `figures:bootstrap`; two `figures:build`
runs in fresh copies with every fetch refused, byte-identical to each other and to
the committed figures and provenance; zero scanner findings; the flattener's
visual-equivalence contract per figure and its three mutation controls; and seven
failure controls — the binary missing, a binary with the wrong checksum, a vendored
package missing (and the same compiled past the input check, where the download is
refused), an invalid source, and the theme or a font changed without a rebuild —
each failing with its own message and leaving no changed output behind.

The mathematics, diagram and image guards also have focused tests,
`scripts/test/typeset-math.test.mjs`, `scripts/test/diagrams.test.mjs` and
`scripts/test/images.test.mjs`, that need no install: each negative case is reported by its own guard, and goes
unreported when that guard is switched off. The diagram tests also hold the
committed `diagrams/provenance.json` to the committed files.

**Not checked:** how the typeset formulas look in a browser (the check proves
their structure, MathML, stylesheet and fonts, not their rendering); how a
diagram looks (the flattener's visual-equivalence contract proves only that
flattening preserves the compiler's drawing); how an image
looks, or whether its alt text describes it well; links written in Markdown prose, links inside components, and
whether an external URL resolves. manifold's reference checks are bounded on
purpose ([docs/reference/navigation.md](../../docs/reference/navigation.md#coverage));
do not describe them as a link checker.

## Reusing the runner

`scripts/lib/packed-consumer.mjs` is the interface; the CLI is only policy.

```js
import { makeWorkRoot, packManifold, runPackedConsumer } from './scripts/lib/packed-consumer.mjs';

const workRoot = await makeWorkRoot();                       // under the system temp dir
const artifact = await packManifold({ repoRoot, destination: workRoot });
const result = await runPackedConsumer({
  source,            // any directory of consumer files
  artifact,
  repoRoot,
  workRoot,
  steps: [{ name: 'build', command: ['pnpm', 'run', 'build'] }],
});
// result: { dir, steps: [{ name, ok, code, ms, output }], failed?, resolution? }
```

It installs with pnpm, checks the lock graph and verifies the installed
archive before the caller’s steps. A failing step records its name and output.
