# The manifold consumer manual

How to build, design, populate, verify and prepare to deploy a site on
`@maquinista-dev/manifold`, in your own repository. You do not need this
repository's history, and you do not need help from its authors.

Start with [getting started](getting-started.md). It takes an empty directory to
a verified site, and every step in it is executed by manifold's own CI.

| Chapter | Read it when |
|---|---|
| **[getting-started.md](getting-started.md)** | You are starting a site. Prerequisites, scaffolding from a verified release archive with `manifold init`, project configuration, the first install, and the frozen build sequence. Executed by `pnpm run check:guide`. |
| **[content.md](content.md)** | You are adding or organizing content: collections, URLs, the site prefix, the navigation tree, tables of contents, drafts, MDX and its fallbacks, mathematics, diagrams, offline Typst figures (`manifold figures`), images, downloads, external references, and links under a prefix. |
| **[design.md](design.md)** | You are designing the site: the landing page as typed data, optional packaged themes (`ledger` and `harbor`) or your own Astro layouts, MDX components per design, and the rule that keeps a design from rewriting content. |
| **[theme-guide.md](theme-guide.md)** | You are creating a custom or new packaged theme aligned with Manifold's design vision: visual restraint, contrast and dark media plates, self-hosted typography, measure splits, overflow containment, zero-JS chrome, optional copy-code buttons, and the theme verification checklist. |
| **[standards.md](standards.md)** | You want recommended design and authoring standards: picking `ledger` vs. `harbor`, landing copy and feature budgets, table column discipline, unnumbered headings, code line lengths, the theme customization ladder, and a pre-publish visual review checklist. |
| **[publishing.md](publishing.md)** | You are publishing: page metadata, the machine surfaces (via `@maquinista-dev/manifold/astro` or explicit routes), exactly what `manifold verify` checks and what it does not, a provider-neutral CI sequence, one illustrative GitHub Actions recipe, deployment, which is yours, and hosting under a path prefix. |
| **[upgrading.md](upgrading.md)** | You are moving to a newer manifold with `manifold upgrade` or a manual pin update, or something broke. Upgrade steps, then troubleshooting by symptom. |
| **[posts.md](posts.md)** | Your site publishes dated posts: a blog, a logbook, a newsletter archive. The post API, walked through against the `examples/tidepool` fixture. |

The manual teaches. The contract is elsewhere:

- [API reference](../reference/README.md): exported names, what each one
  refuses, and type-checked examples.
- [SPECS.md](../SPECS.md): why each boundary is where it is. Read it when the
  manual says *what* and you need *why*.

## Compatibility level

<!-- manual:compat version="0.5.0" -->

**This manual is pinned to manifold `0.5.0`.** The pins in
[getting started](getting-started.md) say `0.5.0` because that is the version in
the package manifest. A release bump moves the package, both fixtures and this
manual together, and `pnpm run check:guide` fails if any of them disagrees.

**`0.5.0` is incompatible.** It moves distribution to verified archives on
GitHub Releases (`xiam/manifold`) installed with `pnpm@12.28.0` and ships the
opt-in consumer tooling (`manifold init`, `manifold upgrade`, `manifold verify`,
`manifold figures`, `@maquinista-dev/manifold/astro`, and the optional packaged
`ledger` and `harbor` themes) alongside the five unchanged I/O-free core
subpaths. See the [changelog](../../CHANGELOG.md#050).

**`0.2.1` is the first version with the document APIs.** The document chapters
use these names, and no earlier version has them:

| API | Subpath | First shipped |
|---|---|---|
| `documentSchema`, `normalizeDocument`, `buildDocumentCatalog` and its views | `/content` | `0.2.1` |
| `buildNavigation`, `breadcrumbs`, `adjacentDocuments`, `tableOfContents` | `/content` | `0.2.1` |
| `catalogOutputsEmitted`, `draftOutputsAbsent`, `navigationReferences`, `referenceTargetsResolve` | `/verify` | `0.2.1` |
| `buildDocumentDiscovery` | `/metadata` | `0.2.1` |
| `renderDocumentLlmsIndex`, `renderDocumentLlmsFull`, `renderDocumentSource` | `/surfaces` | `0.2.1` |

All of them are **additive** under the
[version rule](../SPECS.md#versioning-and-compatibility), so they arrive in a
`z` release: `0.2.0 → 0.2.1`. The [changelog](../../CHANGELOG.md#021) lists them
per subpath.

**`0.2.3` is the first version with the site prefix.** The
[site prefix](content.md#the-site-prefix) chapters use these names, the
fixtures that the tutorial copies import them, and no earlier version has them:

| API | Subpath | First shipped |
|---|---|---|
| `normalizeBase`, `joinBase`; `base` on the catalog input and on `DocumentCatalog` | `/content` | `0.2.3` |
| `base` on `PublishingSite`, read by every surface, and on `SiteIdentity`, read by `buildDiscovery` | `/surfaces`, `/metadata` | `0.2.3` |
| `from` on `StructuredReference` | `/verify` | `0.2.3` |

All of them are **additive**, so they arrive in a `z` release:
`0.2.2 → 0.2.3`. The [changelog](../../CHANGELOG.md#023) lists them. On `0.2.2`,
`pnpm run check` reports `ts(2305)` for `normalizeBase` and `joinBase`. A site at
the domain root that does not use them moves the manifold pin and nothing else
([upgrading](upgrading.md#from-022-to-023)).

**`0.3.0` is incompatible, and it adds no API.** It moves the feed sanitiser
`sanitize-html` from `2.17.7` to `2.18.1` to clear three advisories. That
version restores the fallback markup inside a discarded `<iframe>` as sanitised
markup, where `0.2.3` escaped it to text. A post whose iframe fallback holds an
off-origin `<img>` built on `0.2.3` and stops at `rss.xml` on `0.3.0`, refused
by the same-origin feed check. A check that a build newly fails makes the
class **incompatible**, a `y` release before `1.0.0`: `0.2.3 → 0.3.0`. No
export, type, peer pin or `engines` floor moves, so everything this manual
teaches also works on `0.2.3`. The
[changelog](../../CHANGELOG.md#030) is the release note, and
[upgrading](upgrading.md#from-023-to-030) says what to check in your posts
before you move the pin.

**`0.4.0` is incompatible, and it adds no API.** It moves the exact `astro`
peer from `7.3.2` to `7.4.1` and the Node floor from `>=22.12.0` to
`>=22.22.0`, which is Astro 7.4.1's own floor. An exact peer pin rejects a
consumer still on `astro@7.3.2` at install time, and a raised `engines` floor
stops an install on an older Node under `engineStrict: true`. Either change makes
the class **incompatible**, a `y` release before `1.0.0`: `0.3.0 → 0.4.0`. No
export, type or `verify` verdict changes. The API this manual teaches is the
same on `0.3.0`; only the pins, the Node floor and the Astro version named in
the percent-escape refusal differ. The
[changelog](../../CHANGELOG.md#040) is the release note, and
[upgrading](upgrading.md#from-030-to-040) says which pins move together.

**What is published.** Verified release archives are published on GitHub
Releases (`https://github.com/xiam/manifold/releases`) following the
[verified archive release procedure](../DEPLOYMENT.md). `0.5.0` is prepared in
source and becomes publicly downloadable once the owner publishes the `v0.5.0`
GitHub Release. The primary tutorial teaches the archive-first workflow
(`manifold init` and `manifold upgrade`).

- If you install `0.2.0` and follow the document chapters, `pnpm run check`
  fails with `ts(2305)`/`ts(2307)` against the names above. The package is not
  broken; it predates them. Move the pin to `0.2.1` or later. See
  [missing exports](upgrading.md#missing-exports).
- The [post chapter](posts.md) describes APIs that `0.2.0` already ships.
- manifold's CI proves this manual against a freshly packed artifact of the
  source, not against a previously published tarball. Earlier releases carried
  recipe changes documented in the changelog: offline Typst figures in `0.4.0`
  ([figures with Typst](content.md#figures-with-typst)); build-time KaTeX
  mathematics, static diagrams, and local document images in `0.2.3`; and
  `@astrojs/mdx@8.0.1` with explicit unified math in `0.2.2`.

When a later release changes what this manual teaches, its merge request
updates this section, the pins and the changelog together.

## What you own, and what manifold owns

| You own | manifold owns |
|---|---|
| your repository, content, URLs and navigation order | the content model and its invariants, URL validation, the collision rule |
| your design: either an optional packaged theme (`ledger` or `harbor`) or your own Astro layouts, components, and CSS | the typed presentation contract (`@maquinista-dev/manifold/themes`), optional themes, and data for your layouts: navigation, breadcrumbs, previous/next, tables of contents, page metadata |
| which machine surfaces you publish (by opting into routes in `manifoldDocs` or writing explicit Astro routes) | the generators for `llms.txt`, `llms-full.txt`, raw sources and `robots.txt`, plus optional route injection (`@maquinista-dev/manifold/astro`) |
| your conformance policy (`manifold.verify.ts` or your own script) | the pure checks (`@maquinista-dev/manifold/verify`) and the reusable verifier and figure runners (`@maquinista-dev/manifold/tools`, `manifold verify`, `manifold figures`) |
| CI and deployment | nothing: manifold ships no CI component, required pipeline or deployment |

manifold never imports anything from your project. You install it as a
dependency and never copy it into your repository.

## Where to get this version

The primary workflow installs a verified release archive (`maquinista-dev-manifold-<version>.tgz`
with its `SHA256SUMS` and `SHA512SUMS` sidecars) downloaded from GitHub Releases
(`https://github.com/xiam/manifold/releases`) with `manifold init` and
`manifold upgrade`. Installing `@maquinista-dev/manifold` by package name from
the public npm registry is unsupported. See
[the distribution contract](../SPECS.md#archive-distribution)
and [who can build a public site](publishing.md#who-can-build-a-public-site).

## How this manual stays true

Every fenced block in these chapters, except the post chapter's, carries an
invisible marker that says what manifold's CI does with it:

- **written** into the tutorial;
- **copied** from the fixture;
- **run** as a command;
- **compared** verbatim against a fixture file;
- **parsed** as the CI recipe;
- **skipped**, with the reason in the marker.

`pnpm run check:guide` refuses an unmarked block, a code block in a form it cannot read (a blockquote, indented code; it cross-checks with a CommonMark parser), an excerpt that no longer
matches its file, an include whose file is gone, a recipe whose commands differ
from the tutorial's, and a relative link that does not resolve. The mechanism
is described in [`scripts/lib/manual.mjs`](../../scripts/lib/manual.mjs).
