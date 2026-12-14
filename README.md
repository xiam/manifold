# manifold

A reusable publishing engine for statically generated, content-first Astro
sites. It owns the parts of publishing that are the same for every publication
— the content model and its invariants, the discovery metadata, the feed
sanitiser policy, the machine surfaces — and owns none of the parts that are
not: your identity, your writing, your templates, your taste.

It ships as one package, `@maquinista-dev/manifold`, with five I/O-free core
subpaths plus opt-in consumer tooling, Astro integration helpers, and optional
presentation themes:

| Subpath / binary | What it owns |
|---|---|
| `/content` | the collection schema and its invariants, draft filtering, entry→post normalisation; the document catalog and navigation |
| `/metadata` | canonical, Open Graph, `twitter:card`, and JSON-LD builders; document discovery |
| `/render` | MDX flattening, the feed sanitiser **policy**, the component-registry shape |
| `/surfaces` | the feed, `llms.txt`, `llms-full.txt`, `robots.txt`, and raw-source generators; the document `llms` and source surfaces |
| `/verify` | the pure contract assertions a consumer runs over its own build; document output and reference checks |
| `/themes`, `/themes/ledger/*`, `/themes/harbor/*` | shared pure TypeScript presentation prop contract (`DocumentPage`, `LandingProps`, `NoteProps`, `DiagramProps`, `FigureProps`), shared `Head.astro`, and two optional self-hosted themes (`ledger`, `harbor`) |
| `/astro` | optional `manifoldDocs()` Astro integration (context-only by default; strictly opt-in `routes`) and explicit-route helpers (`createDocumentPageProps`, `createLandingProps`, `createSurfaceHandlers`) |
| `/tools`, `manifold` CLI | reusable `dist/` verification runner (`manifold verify`), offline Typst figure toolchain (`manifold figures`), dependency-free archive-first scaffolder (`manifold init`), and verified rollback-safe pin upgrader (`manifold upgrade`) |

## Requirements and installation

- **Node.js:** `>=22.22.0` (tested on `22.22.2`)
- **pnpm:** `12.28.0`

**Distribution.** `@maquinista-dev/manifold` is distributed as verified release
archives on GitHub Releases (`https://github.com/xiam/manifold/releases`), not
on the public npm registry. Installing `@maquinista-dev/manifold` by package
name from npmjs is unsupported; the `@maquinista-dev` scope is reserved
defensively and publishes no Manifold packages.

> **Release status:** `0.5.0` is prepared in this repository as the first
> GitHub Release archive candidate and is not yet published until the owner
> cuts and verifies the `v0.5.0` GitHub Release. Before publication, test
> locally from a Git clone of this repository by packing an archive from source
> with `make pack`.

Once `v0.5.0` is published, download the verified archive and checksum files
from GitHub Releases into a `releases/` directory beside where your site will
live:

```bash
mkdir -p releases
curl -fsSL -o releases/maquinista-dev-manifold-0.5.0.tgz https://github.com/xiam/manifold/releases/download/v0.5.0/maquinista-dev-manifold-0.5.0.tgz
curl -fsSL -o releases/SHA256SUMS https://github.com/xiam/manifold/releases/download/v0.5.0/SHA256SUMS
curl -fsSL -o releases/SHA512SUMS https://github.com/xiam/manifold/releases/download/v0.5.0/SHA512SUMS
(cd releases && sha256sum --check SHA256SUMS && sha512sum --check SHA512SUMS)
```

Then, from the same parent directory, unpack and scaffold a standalone site
with `manifold init` (zero external dependencies; see
[Getting started](docs/manual/getting-started.md) for the full executed
tutorial):

```bash
mkdir -p .manifold-init
tar -xzf releases/maquinista-dev-manifold-0.5.0.tgz -C .manifold-init
node .manifold-init/package/dist/cli.js init my-docs \
  --archive releases/maquinista-dev-manifold-0.5.0.tgz \
  --theme ledger \
  --title "My Docs" \
  --site https://docs.example \
  --math
cd my-docs
pnpm install --no-frozen-lockfile
pnpm run check && pnpm run build && pnpm run verify
```

To upgrade an existing site to a newer verified release archive, verify its
checksums and run `manifold upgrade` (replace `0.5.0` with the target version;
see [Upgrading](docs/manual/upgrading.md)):

```bash
ARCHIVE="../releases/maquinista-dev-manifold-0.5.0.tgz"
pnpm exec manifold upgrade "$ARCHIVE" --dry-run
pnpm exec manifold upgrade "$ARCHIVE"
pnpm install --frozen-lockfile && pnpm run check && pnpm run build && pnpm run verify
```

Published release archives are immutable. See
[archive distribution](docs/SPECS.md#archive-distribution) and
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## What manifold does

One line per capability, each linked to the page that teaches it:

- **Content admission.** Post and document schemas with fixed invariants:
  non-blank titles and descriptions, declared `draft` flags, and required
  `alt` text for a post's hero image
  ([posts](docs/reference/posts.md#the-schema),
  [documents](docs/reference/documents.md)).
- **A publication catalog.** You choose each document's URL; manifold refuses
  colliding or malformed paths and admits downloads and external references
  ([documents](docs/reference/documents.md)).
- **Navigation.** Explicit trees, breadcrumbs, previous/next and tables of
  contents, returned as data for your layouts
  ([navigation](docs/reference/navigation.md)).
- **A site prefix.** Serve the site under a path such as `/my-site`; every URL a
  surface emits carries it ([site prefix](docs/manual/content.md#the-site-prefix)).
- **Discovery metadata.** Canonical URL, Open Graph, `twitter:card` and JSON-LD
  ([page metadata](docs/manual/publishing.md#page-metadata),
  [document surfaces](docs/reference/document-surfaces.md)).
- **Machine surfaces.** `llms.txt`, `llms-full.txt`, `robots.txt`, verbatim
  `.md`/`.mdx` sources, and an RSS feed for posts
  ([machine surfaces](docs/manual/publishing.md#machine-surfaces),
  [posts](docs/manual/posts.md#5-wire-the-machine-surfaces)).
- **A component registry.** Each MDX component states what it means as text and
  in a feed; `llms-full.txt` and the feed refuse a component that does not
  ([render](docs/reference/render.md#the-registry)).
- **A feed sanitiser.** An allow-list that keeps MathML, makes URLs absolute,
  refuses third-party fetches and accounts for every component; a project may
  add only vetted-inert elements
  ([render](docs/reference/render.md#the-feed-sanitiser-policy)).
- **Draft safety.** Every surface drops drafts on its own, and checks report a
  draft page, source or slug that shipped anyway
  ([posts](docs/reference/posts.md#drafts),
  [documents](docs/reference/navigation.md#draftoutputsabsent)).
- **Licence statements.** Checks that every page, the `llms` files and the
  feed name your licence and carry its deed
  ([posts](docs/reference/posts.md#licence-statements)).
- **Build verification.** Checks that return findings over your own `dist/`:
  every published output emitted, every structured reference resolved
  ([verify](docs/manual/publishing.md#verify-what-is-checked-and-what-is-not)).
- **A pin contract.** Each version ships `consumer-pins.json`, the exact pins it
  requires of you
  ([upgrading](docs/manual/upgrading.md#what-a-version-requires-of-your-pins)).

**Consumer recipes.** These are documented and proven by the fixture, but they
are your configuration, not package features:

- **Mathematics** — Astro's unified processor with `remark-math` and
  `rehype-katex`, in your `astro.config.mjs`. manifold's part is that its feed
  keeps MathML and its MDX parser reads `remark-math`
  ([mathematics](docs/manual/content.md#mathematics)).
- **Figures with Typst** — static SVG files that Typst builds offline from
  vendored inputs, placed with `<Diagram>` and compiled/checked via
  `manifold figures` (`@maquinista-dev/manifold/tools`)
  ([figures with Typst](docs/manual/content.md#figures-with-typst)).

**What manifold does not do.**

- It ships no image, runs no service and deploys nothing. Hosting is yours
  ([deployment is yours](docs/manual/publishing.md#deployment-is-yours)).
- Identity, writing, content structure, and design choice belong to you; the
  packaged `ledger` and `harbor` themes are optional and there is no template
  language ([what you own](docs/manual/README.md#what-you-own-and-what-manifold-owns),
  [design](docs/manual/design.md)).
- The five core subpaths (`/content`, `/metadata`, `/render`, `/surfaces`,
  `/verify`) read no files and fetch no URLs
  ([renderers](docs/SPECS.md#renderers-and-the-component-registry)). Opt-in
  disk/CLI operations live strictly under `/tools` and `bin.manifold`.
- Its checks are not a link checker: links in prose and external link rot are
  not checked ([coverage](docs/reference/navigation.md#coverage)).

## Documentation

Start at **[docs/README.md](docs/README.md)**, the index. In short:

- **[docs/manual/README.md](docs/manual/README.md)** — the consumer manual:
  building a site from an empty directory to a verified static site, authoring
  content and custom themes, and keeping it upgraded. Its tutorial is executed
  by `pnpm run check:guide`.
- **[docs/SPECS.md](docs/SPECS.md)** — the contract: which division owns each
  responsibility, which dependency edges are legal, how the package is named,
  versioned, and distributed.
- **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)** — the release and archive
  verification runbook.
- **[docs/design/README.md](docs/design/README.md)** — the decision index.
- **[CHANGELOG.md](CHANGELOG.md)** — one entry per version, each naming its
  class. Read it before you move a pin; pre-1.0 the version number cannot tell
  you whether an upgrade is safe.

## Layout

```text
packages/engine       the publishable package (@maquinista-dev/manifold)
examples/tidepool     the in-repository consumer proof, a fixture, never deployed
examples/project-site the packed-package consumer proof: not a workspace, built
                      outside the repository against a verified tarball
examples/strict-consumer  manifest-only exact-pin resolution fixture
scripts/              the conformance harness, executable guide, and archive checks
specs/                the TLA+ model of the publication protocol
docs/                 the contract, reference, and consumer manual (docs/manual/)
CHANGELOG.md          the release note, at the root because consumers read it
```

## Development commands

Use a Git clone of the repository (`git clone https://github.com/xiam/manifold.git`)
with Node `22.22.2` and pnpm `12.28.0`. Archive packing (`make pack`) and the
packed-archive verification suites (`pnpm run check:all`, `pnpm run check:guide`)
require a Git checkout because archive verification binds the built bundle to
`git rev-parse HEAD` (a raw tarball extract without `.git` is not supported for
packing). With Corepack, expose the pnpm shim in an existing user-owned bin
directory on your `PATH` with
`corepack enable --install-directory "$HOME/.local/bin" pnpm`, then run
`corepack install`. Install GNU Make and a headless JRE for the formal checks.

```bash
make bootstrap   # install dependencies from the lockfile
make lint        # type-check the package and public API examples, and validate generated pins
make test        # run the verification suites
make pack        # build and verify a test archive
```

`make install` aliases `make bootstrap`. `make check` and `pnpm run check:all`
run the seven verification suites. Run `make help` for individual checks.

## Support, contributing, and security

- **Issues and pull requests:** <https://github.com/xiam/manifold> — see
  [CONTRIBUTING.md](CONTRIBUTING.md).
- **Security reports:** report vulnerabilities privately via GitHub Private
  Vulnerability Reporting — see [SECURITY.md](SECURITY.md).
- **Licensing:** `@maquinista-dev/manifold`, `scripts/`, `examples/strict-consumer`,
  and root documentation are licensed under the MIT License ([LICENSE](LICENSE)),
  with third-party font notices in [packages/engine/NOTICE](packages/engine/NOTICE).
  The example publications (`examples/tidepool` and `examples/project-site`)
  carry their own licences and notices
  (`examples/tidepool/LICENSE`, `examples/tidepool/LICENSE-CONTENT`,
  `examples/tidepool/NOTICE`, `examples/project-site/LICENSE`,
  `examples/project-site/figures/LICENSES.md`).
