# Changelog

`@maquinista-dev/manifold` is distributed as verified installable archives on
GitHub Releases (`https://github.com/xiam/manifold/releases`). See the
[consumer manual](docs/manual/README.md) for installation and upgrades and the
[distribution contract](docs/SPECS.md#archive-distribution) for artifact
verification and immutability.

**Read the entry before you move a pin.** The entry lands with the version
bump so consumers can review it before the archive is released.

**Every entry names its class**, from the three-class table under
[Versioning and compatibility](docs/SPECS.md#versioning-and-compatibility):

| Class | What it means for you |
|---|---|
| **Incompatible** (`y` pre-1.0) | You must change something: adapt to a subpath contract change, satisfy a `verify` check your build newly fails, or move a peer pin in the same commit. |
| **Additive** (`z` pre-1.0) | Something new is available. Your build is unaffected until you use it. |
| **Corrective** (`z` pre-1.0) | A fix, refactor, or documentation change that alters no conforming consumer's build. Move the pin; nothing else. |

The class is what tells you whether an upgrade is safe, because **pre-1.0 the
version number cannot**: additive and corrective changes share the `z` component
until `1.0.0`, so `0.3.0 → 0.3.1` may be a new export or a bug fix. That is
deliberate, and it is why this file exists rather than a version-comparison rule.

**Publication dates** come from the corresponding Release. Entries for the
existing private registry line identify the tag and pipeline that published them.

## 0.5.0

**Incompatible (prepared — not yet released).** Moves distribution to verified
release archives on GitHub Releases (`https://github.com/xiam/manifold/releases`)
installed with `pnpm@12.28.0` and prepares the MIT-licensed public source tree
(root `.gitattributes` export exclusions, `CONTRIBUTING.md`, `SECURITY.md`,
updated `README.md`, `LICENSE` / `NOTICE` parity, public release asset URLs and
checksum verification in `docs/DEPLOYMENT.md`). Existing consumers pinned to
earlier private-registry versions (`0.1.0`–`0.4.0`) remain unaffected on their
pinned lockfiles. Because `0.4.0` predates the `manifold` CLI binary
(`bin.manifold`), the first migration from `0.4.0` to `0.5.0` does not use
`manifold upgrade`: place and checksum-verify `maquinista-dev-manifold-0.5.0.tgz`
(`SHA256SUMS` and `SHA512SUMS`) in `../releases/`, replace
`"@maquinista-dev/manifold": "0.4.0"` in `package.json` with
`"file:../releases/maquinista-dev-manifold-0.5.0.tgz"`, pin
`"packageManager": "pnpm@12.28.0"`, add the strict `pnpm-workspace.yaml`
settings (`strictPeerDependencies: true`, `autoInstallPeers: false`,
`resolvePeersFromWorkspaceRoot: false`, `engineStrict: true`,
`nodeLinker: isolated`, `hoist: false`, `strictDepBuilds: true`,
`allowBuilds: {}`), and remove any legacy `.npmrc` routing file; then run
`pnpm install --lockfile-only --no-frozen-lockfile` followed by
`pnpm install --frozen-lockfile`, `pnpm run check`, `pnpm run build`, and
`pnpm run verify` (see [upgrade steps](docs/manual/upgrading.md#upgrade-steps)).
Once `0.5.0` is installed, subsequent releases can use `pnpm exec manifold upgrade`.
Installing `@maquinista-dev/manifold` by package name from npmjs is unsupported.

Also ships the additive consumer tooling, optional themes, and documentation
additions accumulated since `0.4.0`: new opt-in subpaths
`@maquinista-dev/manifold/tools`, `@maquinista-dev/manifold/themes` (with
optional packaged `ledger` and `harbor` themes), and
`@maquinista-dev/manifold/astro`, the `manifold` CLI binary (`manifold init`,
`manifold upgrade`, `manifold verify`, `manifold figures`), and the
[theme authoring style guide](docs/manual/theme-guide.md), alongside the five
unchanged I/O-free core subpaths.
No existing export is removed, renamed, or narrowed, no existing `verify` check
verdict changes, and no peer constraint, Node floor, or resolver moves
(`astro@7.4.1`, `@mdx-js/mdx@3.1.1`, `remark-math@6.0.0`, Node `>=22.22.0`,
`pnpm@12.28.0`). Adds exact runtime dependency `yaml@2.9.0` (zero transitive
dependencies, zero peers) for loading Markdown/MDX frontmatter in
`manifold verify`.

- **`@maquinista-dev/manifold/tools` and `bin.manifold`:** Ships the reusable
  `dist/` verification runner (`verifyDocumentSite`, `loadMarkdownCollections`,
  `ManifoldVerifyConfig`), automatic structural and strict-manifest checks for
  build-time mathematics, static diagrams/inert SVGs, and local images, the
  Typst SVG flattener (`flattenSvg`), and the locked offline Typst figure
  toolchain (`runFigures`, `manifold figures <bootstrap|verify|build|check>`)
  binding provenance directly to the executing packaged normalizer module
  (`@maquinista-dev/manifold/tools/flatten-svg`).
- **`@maquinista-dev/manifold/themes`:** Ships the shared pure TypeScript
  presentation prop contract (`DocumentPage`, `LandingProps`,
  `DocumentLayoutProps`, `NoteProps`, `DiagramProps`, `FigureProps`,
  `ThemeComponents`) and helpers (`themeSiteHref`, `diagramDescriptionId`,
  `figureWords`, `CODE_COPY_SCRIPT`, `CODE_COPY_SCRIPT_ATTR`,
  `isAllowedThemeScript`).
- **Optional packaged themes (`@maquinista-dev/manifold/themes/Head.astro`,
  `/themes/ledger/*`, `/themes/harbor/*`):** Ships the shared `<head>`
  component and the self-hosted `ledger` and `harbor` documentation themes
  (`Landing.astro`, `DocumentLayout.astro`, `Note.astro`, `Diagram.astro`,
  `Figure.astro`, `theme.css`, and Latin `.woff2` fonts) implementing
  `@maquinista-dev/manifold/themes` with zero remote fetches, prefix-safe
  same-origin URLs, verbatim external URL preservation, `NOTICE`, and per-font
  SIL OFL 1.1 license and provenance files
 , hardened for
  arbitrary landing feature counts (1/2/3/4/6+), all-viewport horizontal table
  scroll containment with preserved `th code` casing and unshredded `table code`,
  zero-JS collapsible mobile navigation in `harbor` (`<details>` gated by
  `@supports selector(::details-content)`), a `#lg-index` jump link in `ledger`,
  landing `<title>`/`og:title` deduplication in `createLandingProps`, offline
  theme stress checks (`scripts/test/theme-stress.test.mjs`), and the consumer
  design and authoring standards guide
  ([`docs/manual/standards.md`](docs/manual/standards.md)), plus wide-screen
  prose/object measure splits (`harbor`: `--prose: 680px` inside `--measure: 820px`
  with shared left axis; `ledger`: `--measure: 40rem` centered prose inside a
  `--measure-wide: 56rem` 3-track grid with wide breakout for code, tables,
  diagrams, figures, and index), default-on progressive-enhancement click-to-copy
  code buttons with CSS-mask icons and an exact-match allowlist in
  `typeset-math`, `diagrams`, and `images` (preserving the existing JSON-LD
  exemption verbatim), and shell command line-wrapping guidance in
  `docs/manual/standards.md`
 .
- **`@maquinista-dev/manifold/astro`:** Ships the optional `manifoldDocs()`
  Astro integration (context-only by default; strictly opt-in `routes` with
  fail-closed concrete static/dynamic collision detection and percent-escaped
  `base` refusal), `expectedFixedSurfaces()`, and the explicit-route helpers
  (`createDocumentPageProps`, `createLandingProps`, `createSurfaceHandlers`
  binding `components: ComponentRegistry` into `llms-full.txt`) without adding
  any `peerDependencies`.
- **`manifold init`, `manifold upgrade`, and `consumer-pins.json` `recipes`:**
  Adds the dependency-free Node-built-in-only clean-room site scaffolder
  (`manifold init` / `initSite`, reading all pins directly from the selected
  `--archive` bytes with zero hardcoded versions and binding a relative `file:`
  archive locator) and the verified pin upgrader (`manifold upgrade` /
  `upgradeSite`, requiring SHA-256 / SHA-512 verification against explicit flags
  or adjacent `SHA256SUMS` / `SHA512SUMS` / `archive.json` sidecars, validating
  `pnpm-lock.yaml` via `checkStandaloneGraph` and exact lock-artifact path +
  SHA-512 integrity binding, and rolling back `package.json` and `pnpm-lock.yaml`
  on failure), extends generated `packages/engine/consumer-pins.json` with
  `recipes.check` (`@astrojs/check`, `typescript`) and `recipes.math` (`katex`,
  `rehype-katex`), and adds exact runtime dependency `semver@7.8.5` (zero
  transitive dependencies, zero peers)
 .
- **Fixture adoption, executable archive-first manual, and `bound-archive` pin gate:**
  Migrates `examples/project-site` onto `@maquinista-dev/manifold/astro`,
  `/themes/ledger`, `/themes/harbor`, `manifold verify` (`manifold.verify.ts`),
  and `manifold figures` (removing duplicated theme, font, route, and verifier
  files while preserving every positive proof and negative control in
  `check:project-site` and Typst figure acceptance); updates `docs/manual/` and
  `check:guide` to execute clean-room unpacked `manifold init`, `bound-archive`
  manifest validation, post-init Kestrel staging, `manifold figures`, and
  `manifold upgrade` alongside legacy private-registry documentation; and adds
  `manifestMode: 'bound-archive'` to `scripts/lib/packed-consumer.mjs` and
  `scripts/check-consumer-pins.mjs`
 .
- **Contract updates (`docs/SPECS.md`):** Documents the additive tooling and
  theme boundaries and records the opt-in reversal of the blanket injected-routes
  ban strictly for `@maquinista-dev/manifold/astro`
  (explicit `src/pages/*` composition stays supported).

**Earlier unreleased documentation and fixture updates (Corrective):**
The manual and `docs/SPECS.md` no longer call the fixtures' highlighter Shiki:
both fixtures highlight code with Prism.

**The post API and `/render` have reference pages, and the README says what
manifold does**.

- **Two new API reference pages.** [`docs/reference/posts.md`](docs/reference/posts.md)
  covers the post model in `/content` and the draft and licence checks in
  `/verify`. [`docs/reference/render.md`](docs/reference/render.md) covers all
  of `/render`: the component registry, MDX flattening, the feed sanitiser
  policy and the checks after sanitising. As on the existing pages, every
  example is compiled against the built package and the page must embed it
  verbatim.
- **The package README names `componentRegions` and `withHtmlFallbacks`.**
  Both have been exported from `/render` since `0.1.0` and were missing from its
  table. The `/content`, `/render` and `/verify` rows link the new pages. This
  change reaches you with the next release.
- **The root README has a capabilities overview**: one line per capability,
  each linked to the page that teaches it, the consumer recipes for mathematics
  and Typst figures, and what manifold does not do.

**`examples/project-site` defaults to the `ledger` design**. `PROJECT_SITE_VARIANT`
still chooses either variant at build time and the conformance runner still
builds both; only the value used when it is unset moves from `harbor` to
`ledger`. The consumer manual's tutorial copies the default variant's files, so
it now copies `ledger` (its `Contents` and `Index` components in place of
harbor's `NavTree` and `TocList`), and the design chapter's quoted default line
follows. Nothing in the package changes.

**`examples/tidepool` has a dark "signal" theme**. Fixture only: the
package, the feed, both `llms*.txt` and the compared `<head>` metadata are
unchanged.

- **New palette and type.** A dark aquamarine ground with one signal accent,
  Space Grotesk for display, IBM Plex Sans for body and IBM Plex Mono for
  labels and code. The fonts are latin-subset woff2 files in
  `examples/tidepool/src/fonts/`, with their OFL texts and a provenance record.
  Nothing is fetched from another origin. The e-ink layer still collapses the
  page to black on white.
- **Every authored element is styled**: headings, lists, links, inline code,
  blockquotes, rules, tables, code blocks, figures and the Callout.
- **Prism highlighting.** Tidepool now sets `markdown.syntaxHighlight: 'prism'`
  in place of its light Shiki theme, so the stylesheet colours code tokens.
- **A numbered note register.** The index numbers published notes, oldest = 01,
  and each note page shows the same number, an "Earlier / Later" pager, and its
  description as a lede. The masthead marks the current section with
  `aria-current="page"`.

**`examples/project-site`'s `ledger` design is a complete book page, and the
fixture highlights code with Prism**. Fixture and manual
only; nothing in the package changes.

- **Ledger styles every authored element**: headings on a book scale, links,
  inline code, lists, blockquotes, rules, tables, code blocks and Prism's token
  classes, plus a numbered contents, a two-column pager and a three-column index
  at the foot. Figure numbers are CSS counters, so no authored word changes.
- **Its fonts are self-hosted**: Source Serif 4 and IBM Plex Mono, committed
  unmodified from their upstream releases under `src/variants/ledger/fonts/`
  with their OFL texts and a provenance record. Nothing is fetched from another
  origin. The tutorial's copy list gains that directory.
- **`astro.config.mjs` sets `syntaxHighlight: { type: 'prism', excludeLangs:
  ['mermaid'] }`**, so a design's stylesheet colours code rather than the
  highlighter's inline styles. Until harbor's own pass, harbor shows code blocks
  uncoloured.

**`examples/project-site`'s `harbor` design is a complete dark manual**. Fixture and manual
only; nothing in the package changes, and the compared `<head>` metadata and
authored words are untouched.

- **Harbor styles every authored element**: headings, links, inline code,
  lists, blockquotes, rules, tables, code blocks with three Prism tones (so
  harbor's code blocks are now coloured too), the Note with a CSS-only icon, and
  diagrams and figures on a white plate with their captions on the dark ground.
- **The contents move to a right rail** labelled "On this page" at 1280px and
  wider; below that they stay inline before the content. The rail is static.
  The sidebar marks the current page, and the pager is two panels.
- **Its fonts are self-hosted**: Latin-1 woff2 subsets of Inter (400–700) and
  JetBrains Mono (400, 500), made from the upstream static web fonts, under
  `src/variants/harbor/fonts/` with their OFL texts and a provenance record
  (input hashes and the subsetting command included). Nothing is fetched from
  another origin.

## 0.4.0

**Incompatible: the exact `astro` peer moves `7.3.2` → `7.4.1`, and the Node
floor moves `>=22.12.0` → `>=22.22.0`**. Any change to an exact
peer constraint is incompatible, whatever the API did, because it rejects a
conforming consumer at install time; so is a raised `engines` floor. Astro
7.4.1 declares `engines.node >=22.22.0` itself, and manifold's own floor is
Astro's, so both move together. The version is therefore `0.4.0`, a `y` step from
`0.3.0`. **What you must change, in one commit**
([upgrading](docs/manual/upgrading.md#from-030-to-040)):

- move `@maquinista-dev/manifold` to `0.4.0` and `astro` to exactly `7.4.1`
  together;
- run Node `22.22.0` or newer, and raise your own `engines.node` to
  `>=22.22.0` if you declare one. Under `engine-strict`, an install on an older
  Node now stops with `EBADENGINE`.

Nothing else moves: no export, type, `verify` verdict or runtime dependency
changes, `@mdx-js/mdx@3.1.1` and `remark-math@6.0.0` stay, and
`@astrojs/markdown-remark` is still a `^7.3.0` peer of Astro's, so
`consumer-pins.json` changes only its `manifold` field, its `astro` pin and
that obligation's `declaredBy`. The fixtures
keep `@astrojs/mdx@8.0.1`, `@astrojs/sitemap@3.7.3` and
`@astrojs/markdown-remark@7.3.1`. Every behaviour the contract states about
Astro was re-checked under 7.4.1 and holds: `markdown.processor` still defaults
to `satteri()`, `dist/` still has no prefix directory under a site prefix, and
a prefix holding a percent-escape still cannot be served, so manifold still
refuses one (the message now names Astro 7.4.1). The move clears
[GHSA-mpr7-6m5w-76rw](https://github.com/advisories/GHSA-mpr7-6m5w-76rw)
(astro 7.1.0–7.3.2, low, SSR only) from your tree. Astro's own 7.4.0 notes add
one stricter behaviour you may meet: a remark or rehype plugin that throws
during content sync now fails `astro build` instead of exiting 0.

**The Typst figure route has no class: it does not change the published
package.** `packages/engine` is untouched by it, and it moves no export,
`verify` verdict, peer pin, dependency or `engines` floor. It is listed because
it changes what the [consumer manual](docs/manual/content.md#figures-with-typst)
teaches.

**Recipe change.** Diagrams, state machines, charts and
technical figures are built with **Typst**, offline, from inputs the site
vendors and locks. It
changes only your own files and scripts, not manifold, so it also works with
`0.3.0`. It **replaces the earlier Mermaid sandbox route**:
`scripts/diagram-job.mjs`, `diagrams/mermaid.json` and the Mermaid source are
gone from the fixture and the tutorial, and the fixture's Mermaid flowchart is
now a Typst figure at the same URL. Delivery is unchanged — a committed SVG
under `public/diagrams/`, placed with `<Diagram>`, shown as an `<img>` — and so
are the inert-SVG scanner and the feed sanitiser. If you copied the Mermaid
route, it keeps working on its own; to move, follow
[moving from the Mermaid route](docs/manual/content.md#moving-from-the-mermaid-route):
copy `figures/`, `scripts/figures.mjs`, `scripts/flatten-svg.mjs` and the current
`scripts/diagrams.mjs`, replace the Mermaid provenance call in your conformance
script with `typstProvenanceFindings`, delete the Mermaid files, add the
`figures:*` scripts, run `npm run figures:bootstrap` once and
`npm run figures:build` after every figure change. `docs/SPECS.md` records the
reversal and its reasons.

**Repository tooling.** The flattener's visual-equivalence test declares one
root devDependency, `@resvg/resvg-js@2.6.2`, its pinned rasterizer. It does not
reach the published package.

Published by the `v0.4.0` tag pipeline; the
Release carries its date and
the publication evidence.

## 0.3.0

**Incompatible.** The feed sanitiser `sanitize-html` moves `2.17.7` →
`2.18.1` to clear three advisories, and the new version newly rejects feed HTML
that `0.2.3` accepted. That case is the first worked example under
[Versioning and compatibility](docs/SPECS.md#versioning-and-compatibility)
("a sanitiser hardening that newly rejects feed HTML a consumer was shipping"),
so the class is Incompatible even though no export, type, peer pin or `engines`
floor moves (`astro@7.3.2`, `@mdx-js/mdx@3.1.1`, `remark-math@6.0.0`,
`node >=22.12.0`). Owner decision on
The security patch clears the CVE. **No pin other than
manifold's moves.** Before you move it, check your posts for `<iframe>`
fallbacks that hold an off-origin image
([upgrading](docs/manual/upgrading.md#from-023-to-030)). If the build fails at
`rss.xml`, read the breaking case below.

- **`sanitize-html` `2.17.7` → `2.18.1`**
  clears
  [GHSA-x3q4-9hxx-gx8m](https://github.com/advisories/GHSA-x3q4-9hxx-gx8m)
  (a `nonTextTags` discard region that ends early on an implied close, so
  `<noscript>` content renders),
  [GHSA-cv27-6wvh-8x7j](https://github.com/advisories/GHSA-cv27-6wvh-8x7j)
  (`meta http-equiv=refresh` `content` still ships `javascript:` and `data:`
  URLs) and
  [GHSA-374f-7chj-9948](https://github.com/advisories/GHSA-374f-7chj-9948)
  (an SVG animation namespace-prefix bypass that allows a `javascript:` URI).
  The feed allow-list admits none of `meta`, `noscript` or the SVG animation
  elements, and probes of all three give the same feed output on both
  versions. The upgrade clears the advisories from your dependency tree.
- **The breaking case: an off-origin `<img>` inside an `<iframe>` fallback.**
  `sanitize-html` `2.17.6` and `2.17.7` escaped the fallback markup inside a
  discarded `<iframe>` to text. `2.18.0` restores it as sanitised markup. On
  `0.2.3` a post with
  `<iframe src="…">… <img src="https://elsewhere.example/poster.jpg"></iframe>`
  built, and its feed item carried the fallback as escaped text. On this
  version the `<img>` reaches the feed as markup, so the same-origin feed check
  (`assertSameOriginFetches`) refuses it and the build stops at `rss.xml`,
  naming the post and the image origin. **To fix it**, drop the off-origin image
  from the fallback, or publish the image from your own site. Before `0.2.0`
  (`sanitize-html@2.17.5`) the same post failed in the same way, so this
  restores the earlier behaviour. `packages/engine/test/surfaces.test.mjs`
  holds both halves: the restored fallback is sanitised markup, and the
  off-origin image is refused.
- **Fallback markup is restored, not only stripped.** A same-origin fallback
  now reaches the feed as markup (for example `<strong>` and an absolutised
  `<a href>`) where `0.2.3` shipped escaped text. As with the `2.17.7` bump
  under `0.2.0`, the feed can differ without a failed build: inside a registered
  component region `assertComponentsSurvived` stops the build, and elsewhere
  the feed item silently changes. A green build is not evidence that your feed
  is unchanged. If that matters to you, diff `dist/rss.xml` across the bump. In
  this repository, both fixtures' builds are byte-identical across it:
  `examples/tidepool`'s `rss.xml` is unchanged, and `examples/project-site`
  has no feed.
- **Known limitation: a component marker inside an `<iframe>` fallback.** A
  registered component written inside an iframe fallback now reaches the feed
  as markup that no check judges. When its `feedElement` is not on the feed
  allow-list, the result is a hollow element, for example
  `<figure data-component="Sparkline"></figure>`, and
  `assertComponentsSurvived` does not report it, because manifold's own parser
  reads the content of an `<iframe>` in the rendered HTML as raw text, so it
  finds no component region to compare. Do not put registered components inside
  an `<iframe>`.
- **The parser pin does not move.** `sanitize-html@2.18.1` declares
  `htmlparser2: ^12.0.0`, so manifold's exact `htmlparser2@12.0.0` stays inside
  that range, and `packages/engine/consumer-pins.json` changes only its
  `manifold` field. In the lockfile `sanitize-html` no longer depends on
  `deepmerge`, and `launder` moves `1.7.1` → `1.7.2`; both are transitive.

**Repository only.** Two changes since `0.2.3` do not reach the published
package. The lockfile refresh under the `astro` peer moves transitive
resolutions in this repository's own install. The first part of the Typst
figure recipe, the
toolchain closure, adds a locked toolchain, vendored packages and fonts to
`examples/project-site`; the manual does not teach the recipe yet, and it
changes no consumer's pins.

Published by the `v0.3.0` tag pipeline; the
Release carries its date and
the publication evidence.

## 0.2.3

**Additive.** A site can be served under a path prefix. New exports, new
optional input fields and one new output field; a refused input (a `site` with
a path) becomes expressible as `base`. No export is removed or renamed, no
existing type narrows, and no `verify` check changes its verdict over a build
that passed on `0.2.2`. No peer pin, dependency or `engines` floor moves
(`astro@7.3.2`, `@mdx-js/mdx@3.1.1`, `remark-math@6.0.0`). The class is the
additive row of the
[three-class table](docs/SPECS.md#versioning-and-compatibility): a new export
and a new optional field, a `z` release before `1.0.0`. **A site at a domain
root moves the manifold pin and nothing else**: at the root prefix every
surface and metadata output is byte-for-byte what `0.2.2` emits, and
`packages/engine/test/legacy-surfaces.test.mjs` holds the surfaces to the
`0.2.2` bytes.

**Host at a domain root or under a path prefix**.

- **`base`, beside `site`**.
  An optional setting on the catalog input, `PublishingSite` and
  `SiteIdentity`; absent is `/`. `site` stays a bare origin. `normalizeBase`
  and `joinBase` are new on `/content`, and `DocumentCatalog` carries the
  canonical `base`. `/my-site` and `/my-site/` are one prefix. Paths stay
  prefix-free; URLs carry the prefix. See
  [the site prefix](docs/manual/content.md#the-site-prefix).
- **A prefix must be unescaped ASCII**
 . A prefix whose
  canonical spelling holds `%` (a literal `%`, a non-ASCII character, a
  reserved character) is refused, because Astro 7.3.2 cannot serve one. No
  released input is newly refused: `0.2.2` had no `base`.
- **Every absolute URL a surface emits carries the prefix**
 : `llms.txt`,
  `llms-full.txt`, the RSS feed, `robots.txt` (`Sitemap:`, and `Allow:` for the
  prefix's root) and the profile JSON-LD. The document surfaces refuse a
  `site.base` that is not the catalog's `base`. A page's canonical URL stays
  yours.
- **Document-relative links are verified**
 . `StructuredReference`
  gains an optional `from`, the page the reference is written on, and a
  relative `href` with one is resolved against that page's prefixed URL. Under
  a prefix a local link outside it is a finding, "names a path outside the site
  prefix". A relative `href` without `from` is still refused, with a new
  message; a `site` with a path is still refused, with a message that names
  `base`.
- **Proven over real builds**
 . Both fixtures build
  at the root and at `/kestrel`; `dist/` has no prefix directory, and the host
  mounts it at the prefix and owns the `/my-site` → `/my-site/` redirect. A
  prefixed `dist/` is built for its prefix: hashed `_astro/` names can differ.
- **The consumer manual teaches it**
 : configuration, link
  forms, hosting with one illustrative nginx stanza, and an
  [upgrade entry](docs/manual/upgrading.md#from-022-to-023).
  The package README describes the site input with its prefix; that change
  reaches consumers with this release.

**Recipe changes since `0.2.2`.** These change your configuration, pins,
components and conformance check, not manifold, and already work with `0.2.2`
([compatibility level](docs/manual/README.md#compatibility-level)): build-time
mathematics typesetting with `rehype-katex`, static diagrams and local document
images and figures.

**Repository tooling.** The prefix scan of the fixtures' built pages,
stylesheets and machine surfaces is a check in this repository, not a `verify`
export. It declares two root devDependencies for that scan,
`htmlparser2@12.0.0` and `lightningcss@1.33.0`. Neither declaration reaches the
published package. `lightningcss` is not one of its dependencies. The package
already depended on `htmlparser2@12.0.0` at `0.2.2`, for `verify`, and that
dependency is unchanged.

Published by the `v0.2.3` tag pipeline; the
Release carries its date and
the publication evidence.

## 0.2.2

**Corrective.** Documentation, fixtures, comments and fixture checks change; no
conforming consumer's build does. In the package, only `README.md`, comments in
`src/render.ts` and the `//peerDependencies` note in `package.json` change. No
export is added, removed, renamed or narrowed, no `verify` check is added or
changes its verdict, and no peer constraint, dependency or `engines` floor moves
(`astro@7.3.2`, `@mdx-js/mdx@3.1.1`, `remark-math@6.0.0`). Nothing for you to
move except the manifold pin itself.

**The recipe moves to `@astrojs/mdx@8.0.1`, and mathematics has a stated
route**.

- **The tutorial and both fixtures pin `@astrojs/mdx@8.0.1`**, the version
  `consumer-pins.json`'s `proven` set already named, so the recipe you copy and
  the set the gate proves now agree. `7.0.5` installed two copies of
  `@astrojs/markdown-remark`; `8.0.1` with the exact `7.3.1` pin installs one.
  Rendered output is unchanged: on the same processor route, `8.0.1` builds
  byte-identical pages to `7.0.5`.
- **Mathematics needs Astro's unified processor, named explicitly:**
  `markdown: { processor: unified({ remarkPlugins: [remarkMath] }) }`, with
  `@astrojs/markdown-remark` pinned. `examples/project-site` and the tutorial
  now use it, with a chapter that has inline and display mathematics, and
  `check:project-site` fails if that page lacks either the `math-inline` or the
  `math-display` markup. On Astro 7's default route, which every consumer on a
  default config was already on, mathematics either **fails the build**
  (`$\frac{a}{b}$`: `ReferenceError: a is not defined`) or **ships silently as
  literal `$…$` text** (brace-free math). `verify` does not detect the second
  case; see [mathematics](docs/manual/content.md#mathematics).
- **The parser peer's rationale is restated.** `@mdx-js/mdx` is manifold's own
  parser for `/llms-full.txt` and the source surfaces. It is also your
  compiler only on the unified route, which is why it stays an exact peer. On
  the default route agreement was verified for ordinary MDX, not guaranteed.
  The reversal is recorded in
  [SPECS.md](docs/SPECS.md#dependency-policy-which-dependencies-become-peers),
  the manifest note and the `render.ts` comments.

**Documentation refreshed after the `0.2.1` release**. The consumer manual's
"What is published" section now says `0.2.1` is published and explains that the
manual is proven against the packed source, so it can describe unreleased
recipe changes between releases. The package README links the consumer manual
instead of the redirect page and explains `consumer-pins.json`; that change
reaches consumers with this release. The root README lists the document API
in the subpath table and describes `check:publisher` and `check:specs`
accurately. The post chapter no longer reads as if `0.2.0` is current.

Published from tag `v0.2.2`.

## 0.2.1

**Additive.** New exports on four subpaths and a new shipped file. No export is
removed or renamed, no existing type narrows, no existing `verify` check changes
its verdict, and no peer pin or `engines` floor moves. Nothing for you to move
except the manifold pin itself. A site with posts and no documents builds
byte-for-byte as it did on `0.2.0`: `renderLlmsIndex`, `renderLlmsFull`,
`renderFeed` and `buildDiscovery` are held to captured `0.2.0`-era output by
`packages/engine/test/legacy-surfaces.test.mjs`.

**Undated documents: a project site's guides, manuals and examples**. A document has a
title, a description, an optional `updatedDate`, and no publication date;
manifold never fabricates one. Its URL and its order are yours. Start at
[getting started](docs/manual/getting-started.md); the API reference is in
[docs/reference](docs/reference/README.md).

- **`/content`.** `documentSchema`, `normalizeDocument`, and
  `buildDocumentCatalog` with its views `publishedDocuments`, `draftDocuments`,
  `findDocument` and `documentSource`. Identity is `(collection, id)`, so two
  collections may share an id. The catalog admits a document set, its
  consumer-resolved paths and static resources, and refuses a URL collision.
  Navigation data: `buildNavigation`, `breadcrumbs`, `adjacentDocuments` and
  `tableOfContents`. manifold returns the data; the layout stays yours.
- **`/surfaces`.** `renderDocumentLlmsIndex`, `renderDocumentLlmsFull` and
  `renderDocumentSource`: `llms.txt`, `llms-full.txt` and each document's raw
  source, for a catalog. A site with both documents and posts passes its posts
  in and still gets one `llms.txt` and one `llms-full.txt`: documents first, in
  catalog order, then posts, with exactly the lines the post renderers emit. The
  feed stays post-only.
- **`/metadata`.** `buildDocumentDiscovery`: canonical URL, Open Graph and
  `WebPage` or `TechArticle` JSON-LD for a document, with an optional
  organisation as author and publisher. `buildDiscovery` and its
  `post`/`profile`/`none` union are unchanged.
- **`/verify`.** Four new checks, `catalogOutputsEmitted`,
  `draftOutputsAbsent`, `navigationReferences` (a helper that turns a
  navigation tree into references) and `referenceTargetsResolve`. **None runs
  unless your conformance script calls it**, so no build that passed on `0.2.0`
  fails on `0.2.1`. If you add them, here is what each reports and the fix:

  | Check | Reports | Fix |
  |---|---|---|
  | `catalogOutputsEmitted` | a published page, a granted raw source, or a local resource that is not in the build output | Emit it: add the route or the source endpoint, or drop the source grant or resource from the catalog. |
  | `draftOutputsAbsent` | a draft's page or raw source that is in the build output | Generate routes from `publishedDocuments(catalog)`, not from every entry. |
  | `referenceTargetsResolve` | a structured reference (a navigation leaf, a `related:` entry, a landing link) whose target is missing, a draft, or not emitted; a fragment only when `renderedIds` supplies the page's ids | Correct the reference, publish the target, or emit it. |

  [Publishing](docs/manual/publishing.md) shows them wired into a conformance
  script.

**The package ships its pin contract, `consumer-pins.json`**. Before this, the only
statement of what a consumer must pin was prose in the manual, and a release
candidate could be green here and still be rejected by a consumer's exact pins
after it was published.

- **What it says.** `peers` are manifold's exact peers. `obligations` are the
  constraints those peers place on other packages. Today there is one:
  `@astrojs/markdown-remark` `^7.3.0`, from `astro@7.3.2`, optional. If you
  pin that package, your pin must satisfy the constraint. `proven` is an exact
  set that manifold's own gate resolves with the release before it is
  published. `resolver` is the npm that resolved it.
- **How to read it without installing.** `npm pack` the exact version, then
  `tar -xOzf` the file out of the tarball. This works with no lockfile and with
  a manifest that does not resolve. See
  [upgrading](docs/manual/upgrading.md#what-a-version-requires-of-your-pins).
- **The upgrade sequence changed in the manual.** Resolve the moved pin
  lock-only first (`npm install --package-lock-only`, then
  `npm ls --all --package-lock-only`), then `npm ci`, check, build and verify.
  The manual executes this sequence, from an empty install and from a stale
  one.
- **Nothing for you to move.** This entry names no pin a consumer must move.
  The root `packageManager` field is a repository tooling pin for the gate and
  is not in the published manifest.

Published by the `v0.2.1` tag pipeline; the
Release carries its date and
the publication evidence.

## 0.2.0

**Incompatible**, three times over. `0.1.1` held back three changes: two because they were already
incompatible and so could not ride a `z` bump, and one because its class was
genuinely arguable and a publication is immutable. All three landed, and the
the `engines.node` addition was classified as **incompatible**.

The rule that verdict now rests on is
[SPECS.md](docs/SPECS.md#versioning-and-compatibility)'s third case, which is
stated as a **category rather than a field**: a change that moves an install-time
compatibility constraint *or a published support declaration*, whatever the API
did. An exact peer pin is one. `engines` is another.

That is deliberately **not** the same as "anything that rejects at install time",
a formulation the contract considered and rejected as wrong in both directions —
and this release happens to show both directions at once. *Widening* an exact
peer would reject nobody and still be incompatible. And the `engines` floor below
may reject nobody either: a conforming consumer already installs the exact
`astro` peer, which declares the same Node floor itself, so under `engine-strict`
that install already stopped — naming Astro. The class describes what the
contract says, not who the error happens to name.

So the three are **not** one per case. Only the `verify` change is case (2); the
`engines` declaration and the exact `astro` peer move are two distinct examples
of case (3). Read all three before you bump — two of them can change the
behaviour of a build that is passing today.

**1 — `verify`'s licence assertions no longer accept evidence a reader never
receives**. Incompatible
case (2): a `verify` verdict changes over an unchanged build.

- `pageStatesLicence` excises non-rendered regions **by parser source range**
  before it looks for the `rel="license"` deed link: comments, `<template>`,
  `<head>` and its implicit head-to-body transition, and the raw-text family.
  A page whose only deed link sits in one of those **passes today and fails
  now** — which is the point, because that page never offered its reader terms.
  An `<a>` written between `<head>` and `</head>` still counts: HTML relocates
  it into the body, so a reader does receive it.
- `feedStatesLicence` parses the feed and reads the **channel's own**
  `<copyright>`, where it previously took the first `<copyright>` anywhere in the
  XML by regular expression. A commented-out one no longer counts, and neither
  does an `<item>`'s — an item's copyright says nothing about the feed's terms.
- **If you followed § 7a before this release, you must change your own script.**
  It told you to extract the channel copyright yourself with a local
  `channelCopyright` helper and pass a synthesized `<copyright>…</copyright>`
  string. That string has no `<channel>` parent, so `feedStatesLicence` now
  reports *"has no `<copyright>` element"* over a feed that is perfectly
  correct — a **false failure on an unchanged, conforming build**. Delete the
  helper and pass the raw feed file:
  `feedStatesLicence(xml, page, licence)`. Do not run an HTML-mode filter over
  the XML first; HTML mode delivers a CDATA section as a comment and cuts it,
  and CDATA is an ordinary way to write RSS character data.
- **Scope, stated rather than implied.** These are editorial checks over your own
  build, not defences against markup written to defeat them. Modelled:
  comments, `<template>`, `<head>`, the raw-text family, self-closing syntax on
  non-void elements. **Not modelled:** insertion modes that discard the anchor
  token, such as `<select>` or a `<frameset>` document. If you need that
  guarantee, parse your output with a reference HTML5 parser and assert over the
  tree.

**2 — the published manifest declares `engines`**. Incompatible case (3): a
published support declaration, newly stated.

- `"engines": { "node": ">=22.12.0" }` — Astro 7's floor, which manifold already
  required and only ever stated in prose. The package is now self-describing: it
  reports the floor when Astro is absent, not yet installed, resolved some other
  way, or when peer enforcement is bypassed with `--legacy-peer-deps`.
- **It binds only if you asked it to.** npm enforces a dependency's `engines`
  only under `engine-strict=true`; by default it prints an `EBADENGINE` warning
  and installs anyway. Set `engine-strict=true` in your project `.npmrc` —
  guide § 1a — or this declaration does nothing for you.
- Your own `engines` declaration is now optional. Keep it only if your build
  needs Node 22 for reasons of its own.

**3 — the exact `astro` peer moves, and the feed sanitiser is stricter**. The **peer move** is what
makes this incompatible, under case (3). The sanitiser and parser bumps that
travel with it are ordinary dependency changes — but the sanitiser is the half
that can change what your build produces, so read it rather than skipping to the
pin.

- **`astro` peer `7.2.0` → `7.3.2`.** Move your pin in the same commit; an exact
  peer rejects the former version at install time. Note that `astro@7.3.2` peers
  on `@astrojs/markdown-remark@^7.3.0` — a range, where `7.2.0` pinned the exact
  `7.2.2`. If you pin `@astrojs/markdown-remark` yourself, that pin is yours to
  move too; manifold does not restate the obligation.
  `@mdx-js/mdx@3.1.1` and `remark-math@6.0.0` are unmoved.
- **`sanitize-html` `2.17.5` → `2.17.7`** clears two advisories inherited at the
  import: stored XSS via an SVG SMIL URI-list scheme-policy bypass, and a
  mutation-XSS / `allowedTags` bypass via a literal `</textarea/>` solidus close.
  The sanitiser is therefore **stricter about markup it used to pass**, and what
  that costs you depends on where the markup sits. Inside a **registered
  component region**, feed generation fails loudly: `assertComponentsSurvived`
  compares the rendered inventory against the sanitised one and **throws**, so
  the build stops at `rss.xml` naming the post and the component. Anywhere
  **else** in a post there is no such guard, and the only effect is that your
  feed item carries less markup than it did — a **silently different feed, not a
  failed build**. So a green build after this upgrade is not evidence that your
  feed is unchanged. If that matters to you, diff `dist/rss.xml` across the
  bump. The stricter direction is the intended one; the markup in question was
  exploitable.
- **`htmlparser2` `10.1.0` → `12.0.0`**, following `sanitize-html@2.17.6` moving
  its declared range from `^10.1.0` to `^12.0.0`. Manifold's own dependency,
  nothing you supply, and no verdict of yours turns on it — see the rationale
  correction below.

**Also in this release, and not incompatible.**

- **The `htmlparser2` rationale was wrong and is corrected.** Since `0.1.0` the
  manifest claimed manifold takes the parser directly *because* `sanitize-html`
  uses one, "so the feed's checks and the feed's sanitiser agree about what the
  document is". That did not survive being checked. Every comparison manifold
  makes runs **its own** parser on both sides — `componentRegions(rendered)`
  against `componentRegions(sanitised)` — and the sanitiser's internal parser
  takes no part in any verdict. Proven by forcing `sanitize-html` onto
  `htmlparser2@10.1.0` while manifold stayed on `12.0.0`, different majors, and
  seeing every suite pass unchanged. What the pin still owes is **dependency
  hygiene**: it stays inside the range `sanitize-html` declares, so the two
  requirements overlap. That **permits** deduplication where npm's topology
  allows it; it does not, and cannot, **promise** one physical copy, because npm
  owns the topology and not this package. The measurement below is what that
  distinction looks like: a consumer holding an *incompatible* `htmlparser2` —
  `10.1.0` against manifold's `12.0.0` — gets private copies under both
  `@maquinista-dev/manifold` and `sanitize-html`, while a consumer on the same
  `12.0.0` deduplicates to one. Neither outcome is promised; both were measured.
  `packages/engine/test/packaging.test.mjs` asserts the overlap from the two
  **manifests**, so it holds in your tree and not only in this repository.
- **Tag creation is the owner's decision, not their permission**
 . The agent holds
  Maintainer and can create the tag; the deployment runbook now says so, and
  states the gate as an authorization the owner records rather than an access
  control that stops anyone.
- The guide's two manifest snippets, its § 8 upgrade command, and the package
  README install line pin `0.2.0`, with `astro@7.3.2` alongside. The § 7b
  snippet had also drifted from the `examples/tidepool` manifest it reproduces;
  both now agree.
- **Fixed: the package README's install command did not do what the line under
  it said.** It read `npm install @maquinista-dev/manifold@<version>` followed by
  *"Pin exactly"* — but an exact selector only decides what npm installs, while
  npm writes the dependency back through `save-prefix`, which defaults to `^`.
  A reader following it recorded `"^0.2.0"` and got a range on their next
  install, which is exactly what this package's exact peers exist to prevent.
  The command is now `npm install --save-exact …`, and the README says why.
  Measured, not reasoned: under the default configuration
  `npm install lodash@4.17.21` records `^4.17.21`, and the same command with
  `--save-exact` records `4.17.21`. The guide's § 7 and § 8 commands already had
  it right; the README was the one surface that did not.
- **§ 1a's starter manifest moves its own `htmlparser2` devDependency `10.1.0` →
  `12.0.0`, and the reason is measured rather than argued.** That pin is *yours*
  — the parser your § 7a conformance script uses — and it is **not** coupled to
  manifold's, as the entry above records. But installing § 1a's manifest
  verbatim against this release shows what the mismatch costs: left at `10.1.0`
  a consumer's tree carries **three** copies of the parser (yours at the root,
  plus private `12.0.0` copies under `@maquinista-dev/manifold` and under
  `sanitize-html`); moved to `12.0.0` it carries **one**. The § 7a script needs
  no change — `Parser`, `startIndex` and `endIndex` behave identically across
  the two majors, checked directly.
- `examples/tidepool` moves to `0.2.0` in the same commit as the manifest, for
  the lockstep reason recorded under `0.1.1`.

Published by the `v0.2.0` tag pipeline; the
Release carries its date and
the publication evidence.

## 0.1.1

**Corrective.** Every conforming consumer upgrades by moving the pin and
nothing else: no export added, removed, renamed, or narrowed; no `verify` check
whose verdict changes over an unchanged build; no peer constraint touched
(`astro@7.2.0`, `@mdx-js/mdx@3.1.1`, `remark-math@6.0.0` are unmoved).

**`packages/engine/src` is byte-identical to `0.1.0`.** This release changes the
version literal, this file, and documentation. It exists to walk the upgrade
path — guide § 8, end to end, on a real external consumer — while the release
machinery is fresh, rather than leaving the first person who needs that path to
discover whether it works. That rehearsal found a real defect, below.

- **Fixed: guide § 8 step 4 named a script it could not assume you have.** It
  said to run `npm run check:conformance` — the name § 7a suggests — and the
  an external consumer
  wires the same `@maquinista-dev/manifold/verify` assertions into a script
  called `check:guidelines`, because that script also enforces its own editorial
  policy. Step 4 stopped at `npm error Missing script: "check:conformance"`. The
  step now names the **role** — the script in your repository that runs
  `@maquinista-dev/manifold/verify` over your own `dist/` — with § 7a's name as
  its default.
- **Fixed: "read the release note before you bump" pointed at nothing.** Five
  places across the guide, the contract, and the deployment runbook — including
  the owner's pre-flight checklist for cutting a tag — instructed a reader to
  consult a release note that had no home. This file is that home, and all five
  now resolve to it.
- The guide's two manifest snippets and the package README install line now pin
  `0.1.1`.
- `examples/tidepool` moves to `0.1.1` in the same commit as the manifest. Not
  bookkeeping: the in-repository consumer pins manifold **exactly**, and npm
  links a local workspace only when the dependent's range accepts the local
  version — so a tidepool left on `0.1.0` resolves *successfully* to the
  published `0.1.0` and the conformance harness quietly tests the previous
  release instead of the candidate. The lockstep invariant is in
  [SPECS.md](docs/SPECS.md#repository-topology).

**Not in this release, deliberately.** Both known fixes to the engine's public
surface are *incompatible* under the table above, so neither belongs in a `z`
bump: one changes a `verify`
verdict over an unchanged build, and
another moves peer pins. Each earns
`0.2.0` when it lands.

A third change is held back for
the opposite reason: its class is genuinely arguable. Adding `engines.node` to
the published manifest changes no conforming consumer's build, which reads
*corrective*, but it rejects at install time under `engine-strict`, which is the
reasoning behind the *incompatible* class's peer-pin case. A publication is
immutable, so that is settled on the ticket before it is released, not decided
in passing here.

Published from tag `v0.1.1`.

## 0.1.0

**First publication.** Initial standalone release of the reusable publishing engine.

- Five subpath exports, ESM only, no root export: `./content`, `./render`,
  `./metadata`, `./surfaces`, `./verify`.
- Three exact-pinned peers, supplied by the consumer because they are shared
  *instances* rather than libraries manifold may keep a private copy of:
  `astro@7.2.0`, `@mdx-js/mdx@3.1.1`, `remark-math@6.0.0`. Node `>=22.12.0` —
  Astro 7's floor, stated in the guide rather than declared in the published
  manifest.
- Published from tag `v0.1.0`.
