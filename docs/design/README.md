# Decisions

Where each locked decision is written down, and what it beat. This page is an
**index**, not a second copy: the reasoning lives in the section named, so there
is one place to change when a decision is revised.

A decision that is reversed stays here, marked as reversed, with the reason. A
name or a shape with no record of what it beat is one nobody can re-argue.

## Structure

| Decision | Rejected alternative | Where |
|---|---|---|
| Three product divisions — inputs, publishing core, independent renderers — with verification crossing all of them and delivery downstream | a fourth "presentation" division; presentation is the project-owned half of the renderer division | [SPECS.md](../SPECS.md#the-mental-model-three-divisions-one-composition-root) |
| The consumer's Astro composition root wires everything, explicitly and typed | a template-configuration API — which is a CMS, an explicit non-goal | [SPECS.md](../SPECS.md#package-and-subpath-boundaries) |
| One package with five public subpaths | one package per division (version skew between halves of one contract) | [SPECS.md](../SPECS.md#package-and-subpath-boundaries) |
| HTML templates stay with the consumer | shipping layouts, which would make manifold a theme system | [SPECS.md](../SPECS.md#renderers-and-the-component-registry) |
| The nested layout: `packages/engine` is the publishable unit, `examples/tidepool` a sibling | hoisting the package to the repository root (loses `git log`/`git blame` without `--follow`, and one manifest cannot be both private root and published package) | [SPECS.md](../SPECS.md#repository-topology) |
| Undated documents are a second model beside posts, with consumer-resolved paths and consumer order | a fabricated `pubDate` and `/posts/` URLs for guides and manuals; replacing the post model (an incompatible change for every consumer) | [SPECS.md](../SPECS.md#documents-and-the-publication-catalog) |
| Post/document path collisions are refused at catalog admission through `reservedPaths` (N1) | leaving them to the built-output inventory check, which would re-implement the collision key and see the collision only after one file overwrote the other | [SPECS.md](../SPECS.md#documents-and-the-publication-catalog) |
| Document navigation is an explicit consumer tree of groups, document references and resource references, validated against the catalog | deriving the tree from collections or the file system (computed order); a free-form link node (the one leaf no check can reach) | [SPECS.md](../SPECS.md#document-navigation-and-reference-integrity) |
| The table of contents consumes Astro's rendered headings | a second Markdown heading-slug algorithm in manifold, which would disagree with Astro's ids on some punctuation and leave dead fragments | [SPECS.md](../SPECS.md#document-navigation-and-reference-integrity) |
| Delivery consumes only the finished `dist/` | rebuilding inside the image, which put the Node version and workspace layout inside the deployment implementation | [SPECS.md](../SPECS.md#delivery-and-the-static-artifact) |

## Naming and distribution

| Decision | Rejected alternative | Where |
|---|---|---|
| The package is `@maquinista-dev/manifold` | `@manifold/engine` — **reversed on 2026-09-10.** A scope reservation defends only the scope actually published under, so keeping `@manifold` would have left it unclaimed publicly: the exact name a dependency-confusion squatter needs | [SPECS.md](../SPECS.md#package-identity) |
| …keeping the `@maquinista-dev` scope defensively | publishing Manifold on npmjs or releasing under an unreserved scope; an unowned published scope is unrecoverable | [SPECS.md](../SPECS.md#package-identity) |
| The product is **manifold** in every published and prose identity; `engine` survives only as the `packages/engine` path | renaming the directory to match (spends the surviving `git log`/`git blame` reach on cosmetics) | [SPECS.md](../SPECS.md#repository-topology) |
| Verified archives for GitHub Releases after owner authorization | new registry publication or installing from a source checkout | [SPECS.md](../SPECS.md#archive-distribution) |
| Preserve private registry pins for versions that already exist | overwriting or removing versions | [SPECS.md](../SPECS.md#historical-registry-publication) |
| `astro`, `@mdx-js/mdx`, `remark-math` as **exact-pinned** peers | keeping all six as dependencies (a second Astro means the schema is built by one instance and validated by another — silent, not a resolution error); caret ranges on the peers (permit exactly the disagreement the peer prevents) | [SPECS.md](../SPECS.md#dependency-policy-which-dependencies-become-peers) |
| Published versions are immutable. Correct by successor or pin revert. Legacy versions may be deprecated | deleting the version, which breaks `pnpm install --frozen-lockfile` for every lockfile that pins it | [DEPLOYMENT.md](../DEPLOYMENT.md) |
| `files: ["dist", "src"]` | dropping the source maps (loses debuggability); inlining `sourcesContent` (fixes `.js.map` only — declaration maps cannot inline) | [SPECS.md](../SPECS.md#archive-distribution) |

## Archive preparation and release

| Decision | Rejected alternative | Where |
|---|---|---|
| The checked TLA+ model separates ordinary verification from protected-tag retention and owner-authorized publication | publishing directly from CI | [Publication.tla](../../specs/Publication.tla), [publication contract](../DEPLOYMENT.md#publication-contract) |
| Prove availability in the legacy registry and the selected GitHub repository | inferring absence from npm metadata or an inaccessible release URL | [owner release procedure](../DEPLOYMENT.md#owner-release-procedure) |
| Compare fresh downloads with the original verified bytes | rebuilding at upload time or trusting the checksum shipped with a changed asset | [owner release procedure](../DEPLOYMENT.md#owner-release-procedure) |

## Where the reasoning actually lives

Nothing on this page is the source of truth. Each row points at the section that
is. If a row and its target disagree, the target wins and the row is a bug.
