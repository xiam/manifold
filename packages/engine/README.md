# @maquinista-dev/manifold

The reusable half of a content-first Astro publication. It owns what is the
same for every publication and nothing that is not: you supply identity,
writing, templates, and taste; manifold supplies the content model, the
discovery metadata, the feed sanitiser policy, the machine surfaces, and the
assertions that prove your build still honours all of them.

**Distribution.** `@maquinista-dev/manifold` is distributed as verified release
archives on GitHub Releases
(`https://github.com/xiam/manifold/releases`:
`maquinista-dev-manifold-<version>.tgz`, `SHA256SUMS`, and `SHA512SUMS`).
Installing by package name from the public npm registry is unsupported.

## Start from a verified archive

Download the release archive and checksums for `0.5.0` from
`https://github.com/xiam/manifold/releases/tag/v0.5.0` (once published; before
publication, pack a test archive from source with `make pack`) into a
`releases/` directory beside where your site will live, verify both checksums
inside `releases/`, and scaffold a standalone `pnpm@12.28.0` site with
`manifold init` (zero dependencies, Node built-ins only):

```bash
mkdir -p releases &&
  curl -fsSL -o releases/maquinista-dev-manifold-0.5.0.tgz https://github.com/xiam/manifold/releases/download/v0.5.0/maquinista-dev-manifold-0.5.0.tgz &&
  curl -fsSL -o releases/SHA256SUMS https://github.com/xiam/manifold/releases/download/v0.5.0/SHA256SUMS &&
  curl -fsSL -o releases/SHA512SUMS https://github.com/xiam/manifold/releases/download/v0.5.0/SHA512SUMS &&
  (cd releases && sha256sum --check SHA256SUMS && sha512sum --check SHA512SUMS) &&
  mkdir -p .manifold-init &&
  tar -xzf releases/maquinista-dev-manifold-0.5.0.tgz -C .manifold-init &&
  node .manifold-init/package/dist/cli.js init my-docs --archive releases/maquinista-dev-manifold-0.5.0.tgz --theme ledger --title "My Docs" --site https://docs.example --math &&
  cd my-docs &&
  pnpm install --no-frozen-lockfile &&
  pnpm run check && pnpm run build && pnpm run verify
```

To upgrade an existing archive-installed site to a newer verified release
archive (replace `0.5.0` with the target version):

```bash
ARCHIVE="../releases/maquinista-dev-manifold-0.5.0.tgz"
pnpm exec manifold upgrade "$ARCHIVE" --dry-run
pnpm exec manifold upgrade "$ARCHIVE"
pnpm install --frozen-lockfile && pnpm run check && pnpm run build && pnpm run verify
```

See the consumer manual:
[Getting started](https://github.com/xiam/manifold/blob/main/docs/manual/getting-started.md)
and
[Upgrading](https://github.com/xiam/manifold/blob/main/docs/manual/upgrading.md).

## Public subpaths and CLI

There is no root export; each subpath is imported by name. The five core
subpaths remain strictly I/O-free; additive tooling, Astro integration, and
optional themes live under their own opt-in subpaths.

| Import / binary | What it gives you |
|---|---|
| `@maquinista-dev/manifold/content` | Posts: `postSchema`, `normalizePost`, `publishedOnly`, `newestFirst`, `sourceExtension`, `sourceHref`, `isPublishedPlaceholder` ([reference](https://github.com/xiam/manifold/blob/main/docs/reference/posts.md)). Undated documents and the publication catalog: `documentSchema`, `normalizeDocument`, `normalizePublicationPath`, `buildDocumentCatalog`, `publishedDocuments`, `draftDocuments`, `findDocument`, `documentSource`, `DOCUMENT_RESERVED_FIELDS`; the site prefix: `normalizeBase`, `joinBase` ([reference](https://github.com/xiam/manifold/blob/main/docs/reference/documents.md)). Document navigation: `buildNavigation`, `breadcrumbs`, `adjacentDocuments`, `tableOfContents` ([reference](https://github.com/xiam/manifold/blob/main/docs/reference/navigation.md)) |
| `@maquinista-dev/manifold/metadata` | `buildDiscovery`, `serializeJsonLd`, `composePageTitle`. Undated documents: `buildDocumentDiscovery` ([reference](https://github.com/xiam/manifold/blob/main/docs/reference/document-surfaces.md)) |
| `@maquinista-dev/manifold/render` | `plainMarkdown`, `markedComponents`, `componentRegions`, `withHtmlFallbacks`, `feedSanitiserPolicy`, `assertComponentsSurvived`, `assertSameOriginFetches`, `assertInertBaseAllowList`, `COMPONENT_MARKER` ([reference](https://github.com/xiam/manifold/blob/main/docs/reference/render.md)) |
| `@maquinista-dev/manifold/surfaces` | `renderFeed`, `renderLlmsIndex`, `renderLlmsFull`, `renderRobots`, `renderSource`. Undated documents: `renderDocumentLlmsIndex`, `renderDocumentLlmsFull`, `renderDocumentSource` ([reference](https://github.com/xiam/manifold/blob/main/docs/reference/document-surfaces.md)) |
| `@maquinista-dev/manifold/verify` | Posts: `draftLeaks`, `draftFileEmitted`, `pageStatesLicence`, `textStatesLicence`, `feedStatesLicence` ([reference](https://github.com/xiam/manifold/blob/main/docs/reference/posts.md#checking-a-build)). Document outputs and structured references: `catalogOutputsEmitted`, `draftOutputsAbsent`, `navigationReferences`, `referenceTargetsResolve` ([reference](https://github.com/xiam/manifold/blob/main/docs/reference/navigation.md)) |
| `@maquinista-dev/manifold/themes` | Shared pure TypeScript prop contract (`DocumentPage`, `Landing`, `LandingProps`, `DocumentLayoutProps`, `NoteProps`, `DiagramProps`, `FigureProps`, `ThemeComponents`) and helpers (`themeSiteHref`, `diagramDescriptionId`, `figureWords`, `CODE_COPY_SCRIPT`) ([reference](https://github.com/xiam/manifold/blob/main/docs/reference/tools.md)) |
| `@maquinista-dev/manifold/themes/Head.astro`, `/themes/ledger/*`, `/themes/harbor/*` | Shared `<head>` component and two optional self-hosted themes (`Landing.astro`, `DocumentLayout.astro`, `Note.astro`, `Diagram.astro`, `Figure.astro`, `theme.css`, self-hosted Latin `.woff2` fonts with `NOTICE` and SIL OFL 1.1 texts) ([reference](https://github.com/xiam/manifold/blob/main/docs/reference/themes.md)) |
| `@maquinista-dev/manifold/astro` | Opt-in `manifoldDocs()` Astro integration (context-only by default; explicit opt-in `routes` with fail-closed collision checks), `expectedFixedSurfaces()`, and explicit-route helpers (`createDocumentPageProps`, `createLandingProps`, `createSurfaceHandlers`) ([reference](https://github.com/xiam/manifold/blob/main/docs/reference/astro.md)) |
| `@maquinista-dev/manifold/tools`, `manifold` CLI | `verifyDocumentSite` / `manifold verify`, offline Typst figure runner `runFigures` / `manifold figures <bootstrap\|verify\|build\|check>`, `flattenSvg`, `initSite` / `manifold init`, and `upgradeSite` / `manifold upgrade` ([reference](https://github.com/xiam/manifold/blob/main/docs/reference/tools.md)) |

```ts
import { postSchema } from '@maquinista-dev/manifold/content';
import { buildDiscovery } from '@maquinista-dev/manifold/metadata';
```

## The site input: an origin, and an optional prefix

The site input shapes — the catalog input, the surfaces' `PublishingSite` and
the metadata `SiteIdentity` — take `site`, a bare `http(s)` origin such as
`https://example.org`, and an optional `base`, the path prefix
the site is served under, such as `/my-site`. Absent, `base` is `/`, the domain
root, and the output is what it was before prefixes existed. `/my-site` and
`/my-site/` are the same prefix. Give Astro's `base` the same value from the
same constant.

Paths stay prefix-free: catalog paths, sources, resources and navigation are
written exactly as at the root. manifold's surfaces add the prefix to every URL
they emit. Your templates add it with `joinBase(base, path)` from `/content`,
and `normalizeBase` canonicalises the setting. A prefix that holds a
percent-escape is refused, because Astro 7.4.1 cannot serve one: spell it in
unescaped ASCII. The host mounts `dist/` at the prefix and redirects `/my-site`
to `/my-site/`. See the manual's
[site prefix](https://github.com/xiam/manifold/blob/main/docs/manual/content.md#the-site-prefix)
and [hosting under a prefix](https://github.com/xiam/manifold/blob/main/docs/manual/publishing.md#hosting-under-a-prefix).

## Peer dependencies

`astro`, `@mdx-js/mdx`, and `remark-math` are **exact-pinned peers**, not
dependencies, because they are shared *instances* rather than libraries this
package may own a private copy of: the content schema is built with your
Astro's `zod`, and `@mdx-js/mdx` with `remark-math` is what this package
parses MDX with. When your Astro config names the unified processor
(`markdown: { processor: unified({ remarkPlugins: [remarkMath] }) }`, the route
mathematics needs) it is also what your build compiles MDX with. On Astro 7's
default satteri route it is not, and agreement is verified for ordinary MDX but
not guaranteed by the peer. Two copies fail silently — a schema built by one
instance and validated by another — rather than failing to resolve.

The pins are exact for the same reason, so **a peer bump is an incompatible
change** whatever the API did: it rejects a consumer sitting on the former pin
at install time.

## The pin contract: `consumer-pins.json`

Every release from `0.2.1` onward ships `consumer-pins.json` in the package. It
states what that version requires of your dependency pins: `resolver` (the exact
resolver used by manifold's consumer gate), `peers` (the exact peers above),
`obligations` (constraints that those peers place on other packages, which apply
if you pin them), `proven` (one exact set of pins that the gate resolves to a
valid graph before the version is published), `recipes` (`check` and `math`
exact pins used by `manifold init`), and the `manifold` version it is for.

Read it before you install. The manual shows how to retrieve it from the
version's tarball without installing anything:
[what a version requires of your pins](https://github.com/xiam/manifold/blob/main/docs/manual/upgrading.md#what-a-version-requires-of-your-pins).

## Documentation

The package tarball carries this file and the source; the full documents live
in the repository.

- **The consumer manual** — [docs/manual/README.md](https://github.com/xiam/manifold/blob/main/docs/manual/README.md):
  the entry point for building a site and keeping it upgraded.
- **Getting started** — [docs/manual/getting-started.md](https://github.com/xiam/manifold/blob/main/docs/manual/getting-started.md):
  an empty directory to a verified static site.
- **The contract** — [docs/SPECS.md](https://github.com/xiam/manifold/blob/main/docs/SPECS.md):
  which division owns what, which dependency edges are legal, how versions are
  assigned.
- **Releases** — [docs/DEPLOYMENT.md](https://github.com/xiam/manifold/blob/main/docs/DEPLOYMENT.md).

## Licence

MIT — see [LICENSE](LICENSE) and [NOTICE](NOTICE).
