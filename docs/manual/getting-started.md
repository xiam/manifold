# Getting started: from an empty directory to a verified site

This chapter builds a complete project site on manifold — a landing page,
guides, a nested manual, an example with a download, and the machine surfaces —
and proves it. You start from an empty directory with a verified release
archive, scaffold the project with `manifold init`, overlay Kestrel's content
and verification config, add one page of your own, and finish with a repository
that installs, type-checks, builds, and verifies with four commands.

The site is **Kestrel**, a fictional backup tool's documentation. Its files are
the repository's packed-package fixture,
[`examples/project-site`](../../examples/project-site/README.md). You scaffold
the project manifest and pnpm settings directly with `manifold init`, write a
few files from this page, and copy Kestrel's site files from the fixture. The
later chapters explain what each part does: [content](content.md),
[design](design.md), [publishing and verification](publishing.md).

**This chapter is executed.** `pnpm run check:guide` in the manifold repository
starts in an empty isolated directory outside the repository with no ancestor
`node_modules` and the manifold registry unavailable, unpacks the verified
archive, executes the documented `manifold init` command, stages only the
post-init files this page tells you to write or copy, validates the generated
manifest with its `file:` archive locator intact, installs from the archive, and
runs the commands below in order. If a step here stops working, that check fails
before the change merges. Parts that cannot be executed offline — such as your
git commits and downloading a published GitHub Release — are marked as skipped.

## Before you start

**Read the compatibility level first.** This manual targets the package
version in [the manual's README](README.md#compatibility-level). In short, the
document APIs this chapter uses first ship in `0.2.1`, the site-prefix helpers
first ship in `0.2.3`, and the simplified consumer tooling (`manifold init`,
`manifold upgrade`, `manifold verify`, `manifold figures`,
`@maquinista-dev/manifold/astro`, and the optional packaged `ledger` / `harbor`
themes) is documented at the current compatibility level (`0.5.0`; see
[the changelog](../../CHANGELOG.md#050)).
Manifold’s own CI runs this tutorial against the verified test archive.

You need:

| Requirement | Value | Why |
|---|---|---|
| Node | `>=22.22.0` | manifold's floor, which is Astro's own (`astro@7.4.1` declares `>=22.22.0`), declared in the scaffolded `package.json` too. It also covers `manifold verify`, which imports your `manifold.verify.ts` directly and needs Node's unflagged type stripping (22.18.0 or newer). See [the Node floor](#the-node-floor). |
| pnpm | `12.28.0` | The resolver used to test this tutorial. `engineStrict: true` enforces the Node floor. |
| Release archive | `maquinista-dev-manifold-0.5.0.tgz` with `SHA256SUMS` and `SHA512SUMS` | The verified release archive downloaded from GitHub Releases (`https://github.com/xiam/manifold/releases/tag/v0.5.0` once published, or packed from source with `make pack`) and placed beside your project directory (for example under `releases/`). Installing `@maquinista-dev/manifold` by package name from npmjs is unsupported. |
| git | any | You commit the lockfile the first install writes. |

Check the runtime:

<!-- manual:skip reason="a check on your machine; the gate runs under its own Node, which CI pins" -->
```sh
node --version   # v22.22.0 or newer
corepack pnpm@12.28.0 --version
```

## 1. Place and verify the release archive

Download the verified release archive (`maquinista-dev-manifold-0.5.0.tgz`,
`SHA256SUMS`, and `SHA512SUMS`) from
`https://github.com/xiam/manifold/releases/download/v0.5.0/` (once published;
before publication, build a local test archive with `make pack`) into a
`releases/` directory beside where your site repository will live, and verify
its checksums before unpacking it:

<!-- manual:skip reason="checksum verification runs on your downloaded release bundle; check:guide stages a freshly verified test bundle in releases/" -->
```sh
(cd releases && sha256sum -c SHA256SUMS && sha512sum -c SHA512SUMS)
```

Keep the archive bundle outside the generated site directory (or in a sibling
`releases/` directory) so the scaffolded `package.json` binds a clean relative
`file:` locator to it. Nobody who only *visits* the built `dist/` needs the
archive: manifold runs only during the build, and `dist/` is static files. See
[who can build a public site](publishing.md#who-can-build-a-public-site).

## 2. Create the project and its pnpm configuration

Unpack the verified archive into a temporary directory and run `manifold init`
directly from the unpacked binary. `manifold init` imports only Node built-ins,
so it works in an empty directory with zero `node_modules` and zero registry
access:

<!-- manual:run id="init" -->
```sh
mkdir -p .manifold-init
tar -xzf releases/maquinista-dev-manifold-0.5.0.tgz -C .manifold-init
node .manifold-init/package/dist/cli.js init kestrel-site --archive releases/maquinista-dev-manifold-0.5.0.tgz --theme ledger --title Kestrel --site https://kestrel.example --math
```

Enter the newly created site directory and initialize Git (you can remove
`.manifold-init/` once scaffolding finishes):

<!-- manual:skip reason="the gate steps into kestrel-site directly without initializing a git repository" -->
```sh
rm -rf .manifold-init
cd kestrel-site
git init
```

`manifold init` reads every dependency pin directly from the verified archive's
`package.json` and `consumer-pins.json` and generates a complete starter site:

- **`package.json`** with exact versions (no caret, no tilde):
  - **`@maquinista-dev/manifold`** bound to the relative archive locator
    `file:../releases/maquinista-dev-manifold-0.5.0.tgz`;
  - **`astro`, `@mdx-js/mdx` and `remark-math`** — manifold's exact peers. They
    are shared *instances*, not private libraries: the content schema uses your
    Astro's `zod`, and `@mdx-js/mdx` + `remark-math` parse MDX for
    `/llms-full.txt` and compile it on the unified route so both share one
    parser and one math plugin. Changing any exact peer is an
    [incompatible change](../SPECS.md#versioning-and-compatibility), whatever
    the API did;
  - **`@astrojs/mdx`, `@astrojs/sitemap` and `@astrojs/markdown-remark`** —
    the proven Astro integrations and unified Markdown processor;
  - **`rehype-katex` and `katex`** (added by `--math`) — build-time KaTeX
    typesetting, stylesheet and fonts bundled locally into `_astro/`
    ([mathematics](content.md#mathematics));
  - **`@astrojs/check` and `typescript`** in `devDependencies` — what
    `astro check` runs;
  - **`engines.node` (`>=22.22.0`)**, **`packageManager` (`pnpm@12.28.0`)**, and
    scripts `dev`, `build`, `check`, and `verify` (`manifold verify`).
- **`pnpm-workspace.yaml`** — strict standalone pnpm 12 configuration
  (`strictPeerDependencies: true`, `autoInstallPeers: false`,
  `resolvePeersFromWorkspaceRoot: false`, `engineStrict: true`,
  `enablePrePostScripts: true`, `nodeLinker: isolated`, `hoist: false`,
  `strictDepBuilds: true`, `allowBuilds: {}`).
- **Starter site files** — `astro.config.mjs` wired with `manifoldDocs`,
  `manifold.verify.ts`, `tsconfig.json`, `src/manifold.ts`, `src/site.ts`,
  `src/schema.ts`, `src/content.config.ts`, `src/catalog.ts`,
  `src/navigation.ts`, `src/landing.ts`, `src/lib/components.ts`, and starter
  content under `src/content/`.

These pins explicitly satisfy manifold's peers and the optional
`@astrojs/markdown-remark` obligation. See the version's
[pin contract](upgrading.md#what-a-version-requires-of-your-pins) for constraints
on additional pins. (If your site relies on local raster images through Astro's
default image service and wants `sharp` pinned explicitly rather than relying on
Astro's optional dependency, add `"sharp": "0.35.5"` as `examples/project-site`
does; see [images](content.md#images).)

**`.gitignore`** keeps the installed dependencies and generated site files out
of Git. Commit the lockfile with the manifest:

<!-- manual:file path=".gitignore" -->
```gitignore
/node_modules/
/dist/
/.astro/
```

**`tsconfig.json`** is required, not optional. `manifold init` creates a starter
copy; for Kestrel (which checks all project files while excluding `dist`), keep:

<!-- manual:file path="tsconfig.json" -->
```json
{
  "extends": "astro/tsconfigs/strict",
  "include": [".astro/types.d.ts", "**/*"],
  "exclude": ["dist"]
}
```

manifold reaches you only through subpath exports, such as
`@maquinista-dev/manifold/content`. TypeScript reads those exports only under the
module resolution that `tsconfig.json` selects. Without the file, `pnpm run build`
still succeeds because Vite reads exports natively, and bare `astro check` on a
site whose routes are injected via `@maquinista-dev/manifold/astro` would
silently drop its `.ts` files; `manifold init` therefore configures
`"check": "astro check --tsconfig tsconfig.json"` so a missing `tsconfig.json`
fails `pnpm run check` immediately instead of passing silently.
`pnpm run check:guide` deletes this file on purpose and requires
`pnpm run check` to fail.

## 3. Copy the site's files from the fixture

The scaffolded `kestrel-site/` is already a complete starter site you can install
and build as-is. To populate it with Kestrel's full example (guides, nested
manual, mathematics, static diagrams, Typst figures, local images, downloads,
and strict per-page verification), clear the starter `src/` directory while
leaving `package.json`, `pnpm-workspace.yaml`, `.gitignore`, and `tsconfig.json`
untouched:

<!-- manual:skip reason="check:guide clears the init starter src/ directory before copying the included Kestrel files" -->
```sh
rm -rf src
```

Then copy these files from
[`examples/project-site`](../../examples/project-site/README.md) into
`kestrel-site/` at the same paths. This is the complete list: the site needs no
copied themes, fonts, route templates, or verification scripts — those all come
from `@maquinista-dev/manifold`. A line that ends in `/` is a directory, copied
whole: the vendored Typst packages, fonts and license texts the figures are
built from, committed as their authors published them.

<!-- manual:include from="examples/project-site" -->
```text
astro.config.mjs
manifold.verify.ts
src/site.ts
src/landing.ts
src/schema.ts
src/content.config.ts
src/catalog.ts
src/manifold-base.ts
src/manifold.ledger.ts
src/lib/components.ts
src/content/guides/quick-start.md
src/content/manual/getting-started/installing.md
src/content/manual/getting-started/images/doctor-output.png
src/content/manual/getting-started/images/snapshot-layout.svg
src/content/manual/getting-started/images/rule.svg
src/content/manual/getting-started/configuring.mdx
src/content/manual/reference/commands.md
src/content/manual/reference/storage.mdx
src/content/manual/reference/images/usage-chart.png
src/content/manual/reference/roadmap.md
src/content/examples/nightly-backup.md
public/downloads/kestrel.example.toml
public/diagrams/retention-window.svg
public/diagrams/backup-flow.svg
public/diagrams/architecture.svg
public/diagrams/job-states.svg
public/diagrams/snapshot-usage.svg
public/diagrams/retention-sets.svg
diagrams/provenance.json
figures/.gitignore
figures/figures.json
figures/lock.json
figures/LICENSES.md
figures/licenses/
figures/packages/
figures/fonts/
figures/theme.typ
figures/backup-flow.typ
figures/architecture.typ
figures/job-states.typ
figures/snapshot-usage.typ
figures/retention-sets.typ
```

In five groups:

| Group | Files | Chapter |
|---|---|---|
| Identity & Astro wiring | `src/site.ts`, `astro.config.mjs`, `src/manifold-base.ts` | [content](content.md#identity-and-origin), [publishing](publishing.md#machine-surfaces) |
| Content model | `src/schema.ts`, `src/content.config.ts`, `src/catalog.ts`, `src/lib/components.ts`, `src/content/**` (with its `images/`), `public/downloads/**`, `public/diagrams/**`, `diagrams/**`, `figures/**` (the figure sources, `figures.json`, the theme, the lock and the vendored packages and fonts) | [content](content.md), [diagrams](content.md#diagrams), [images](content.md#images) |
| Design | `src/landing.ts`, `src/manifold.ledger.ts` (imports the packaged `ledger` theme from `@maquinista-dev/manifold/themes/ledger/*`) | [design](design.md) |
| Verification | `manifold.verify.ts` (run by `manifold verify`) | [publishing](publishing.md#verify-what-is-checked-and-what-is-not), [mathematics](content.md#mathematics), [diagrams](content.md#diagrams), [images](content.md#images) |

The fixture ships two tiny theme entry files (`src/manifold.ledger.ts` and
`src/manifold.harbor.ts`) to prove that one site's content renders unchanged
through two packaged designs. Your site needs one, so this list copies only
`src/manifold.ledger.ts`, and `astro.config.mjs` defaults to `ledger`.

## 4. Add a page of your own

Adding ordinary content is a content file plus one navigation entry. No layout,
route or package change is involved. Write a new guide:

<!-- manual:file path="src/content/guides/restoring.md" -->
```markdown
---
title: Restoring a snapshot
description: Find the snapshot you need and copy its files back.
related:
  - /manual/reference/commands/#kestrel-list
---

Kestrel never changes a snapshot after taking it. Restoring is copying files
back out of one.

## Find the snapshot

List a job's snapshots, newest first, and note the name of the one you need.

## Copy the files back

Every snapshot is an ordinary directory under the job's destination. Copy
the files you need with any tool you like.
```

`related:` is this site's own frontmatter field (`src/schema.ts`). It is a list of
links the author keeps in *data*, so `manifold verify` can check each target,
fragment included. A link written in the Markdown body is not checked by
anything. [Content](content.md#structured-references-versus-prose-links)
explains the difference.

Then place the page in the navigation. This file replaces the fixture's, with
one new line under "Get started":

<!-- manual:file path="src/navigation.ts" -->
```ts
/**
 * The site's navigation tree: explicit, ordered, and checked by manifold.
 *
 * This is the one place reading order is declared. `buildNavigation` refuses a
 * node that names a document the catalog does not hold, a draft, or a resource
 * it did not admit, so a renamed chapter breaks the build rather than a link.
 */
import type { NavigationNode } from '@maquinista-dev/manifold/content';

export const NAVIGATION: NavigationNode[] = [
  {
    kind: 'group',
    label: 'Get started',
    children: [
      { kind: 'document', collection: 'guides', id: 'quick-start' },
      { kind: 'document', collection: 'guides', id: 'restoring' },
    ],
  },
  {
    kind: 'group',
    label: 'Manual',
    children: [
      {
        kind: 'group',
        label: 'Getting started',
        children: [
          { kind: 'document', collection: 'manual', id: 'getting-started/installing' },
          { kind: 'document', collection: 'manual', id: 'getting-started/configuring' },
        ],
      },
      {
        kind: 'group',
        label: 'Reference',
        children: [
          { kind: 'document', collection: 'manual', id: 'reference/commands' },
          { kind: 'document', collection: 'manual', id: 'reference/storage' },
        ],
      },
    ],
  },
  {
    kind: 'group',
    label: 'Examples',
    children: [
      { kind: 'document', collection: 'examples', id: 'nightly-backup' },
      { kind: 'resource', id: 'sample-config' },
      { kind: 'resource', id: 'toml-spec' },
    ],
  },
];
```

The page now has a URL (`/guides/restoring/`), a place in the index at the foot
of every page, breadcrumbs, previous and next links, numbered contents of its
headings, a raw-source endpoint, and entries in `/llms.txt` and
`/llms-full.txt`. All of them come from data the site already had.

## 5. Bootstrap once: create the lockfile

The first install resolves the declared dependencies against the bound release
archive and writes `pnpm-lock.yaml`. Run it with pnpm 12.28.0 available on
`PATH`. On a machine with Corepack, you can expose a pnpm shim in an existing
user-owned bin directory on `PATH` with
`corepack enable --install-directory "$HOME/.local/bin" pnpm`.

<!-- manual:run id="bootstrap" -->
```sh
pnpm install --no-frozen-lockfile
```

Commit the manifest and the lockfile together:

<!-- manual:skip reason="a git commit in your repository; the gate has no repository to commit to" -->
```sh
git add .
git commit -m "Kestrel site on manifold"
```

Clean checkouts and CI use a frozen install. A frozen install refuses a
missing or stale lockfile. Use [upgrading](upgrading.md#upgrade-with-manifold-upgrade)
to verify a newer candidate archive, update pins, and regenerate the lockfile.

## 6. Every build from now on

From a clean checkout, and in CI, the sequence is:

<!-- manual:run id="ci" -->
```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run build
pnpm run verify
```

| Command | What it proves |
|---|---|
| `pnpm install --frozen-lockfile` | The committed lockfile installs as written. |
| `pnpm run check` | Your *typed* use of manifold compiles against the version you installed. A removed export or a narrowed type fails here, and nowhere else. |
| `pnpm run build` | The site builds. manifold's admission checks run during the build: the catalog refuses colliding or malformed URLs, and the navigation refuses a reference to a document that does not exist. |
| `pnpm run verify` | Runs `manifold verify` with your `manifold.verify.ts`. The built `dist/` matches the catalog. Every published page, source and download was emitted. No draft output was. Every structured reference resolves. |

When everything passes, `pnpm run verify` prints one line like this:

<!-- manual:skip reason="example output; the counts change as content does" -->
```text
conformance: 7 published documents, 1 draft(s) absent, 20 references resolved, 22 files checked
```

`pnpm run check:guide` runs `manifold init`, stages the post-init files above,
runs the bootstrap and CI sequence, and then breaks the tutorial four ways and
requires each break to fail: a broken `init` command fails scaffolding; without
`tsconfig.json`, `pnpm run check` fails; with the new page's `related:` fragment
pointing at a heading that does not exist, `pnpm run verify` fails; and with the
verify script misnamed, the sequence stops. When one of your own builds fails,
[troubleshooting](upgrading.md#troubleshooting) lists the failures by symptom.

## 7. What is yours now

The whole site is yours: content, design choice (a packaged theme or your own
Astro components), the verification policy in `manifold.verify.ts`, CI, and
deployment. manifold is a dependency. You never copy its code into your
repository, and it never imports anything from your project. The next chapters
explain each part, so you can change it with confidence:

- [Content](content.md): collections, URLs, navigation, drafts, MDX,
  mathematics, diagrams, Typst figures, images, downloads and external
  references.
- [Design](design.md): the landing page as data, optional packaged themes or
  your own layouts, and the rule that keeps a design from rewriting content.
- [Publishing and verification](publishing.md): metadata, machine surfaces,
  exactly what `pnpm run verify` checks, a CI sequence, and deployment.
- [Upgrading and troubleshooting](upgrading.md).

## The Node floor

manifold declares `engines.node: ">=22.22.0"`, which is Astro's own floor:
`astro@7.4.1` declares the same. `manifold init` writes the same floor into your
`package.json`. With `engineStrict: true`, pnpm refuses an install on an older
Node and names the package whose floor failed: `@maquinista-dev/manifold`,
`astro` or your site.

`manifold verify` has one more requirement of its own, and the floor already
covers it: it imports `manifold.verify.ts` (and through it `src/catalog.ts`,
`src/landing.ts` and `src/schema.ts`) directly, so the build and the check share
one catalog and cannot disagree about a URL. Plain Node runs a `.ts` file only
with built-in type stripping, which is unflagged from Node 22.18.0, below
Astro's floor. Your site may set a higher floor for reasons of its own; it
cannot set a lower one.
