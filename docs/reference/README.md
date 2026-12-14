# API reference

One page per public contract that is larger than its signatures. Each page
states the exported names, what each one refuses, and small examples. The
examples are **type-checked**: each page's code is a verbatim excerpt of a file
under `packages/engine/test/types/`, which `pnpm run check:manifold` compiles
against the built package, and `test/reference-examples.test.mjs` refuses any
drift between the page and the file.

The *why* behind each contract is in [SPECS.md](../SPECS.md). A reference page
states the API; it does not re-argue the decision.

| Page | Subpath | Contract in SPECS.md |
|---|---|---|
| [documents.md](documents.md) | `@maquinista-dev/manifold/content` | [Documents and the publication catalog](../SPECS.md#documents-and-the-publication-catalog) |
| [document-surfaces.md](document-surfaces.md) | `@maquinista-dev/manifold/metadata`, `@maquinista-dev/manifold/surfaces` | [Document discovery and machine surfaces](../SPECS.md#document-discovery-and-machine-surfaces) |
| [navigation.md](navigation.md) | `@maquinista-dev/manifold/content`, `@maquinista-dev/manifold/verify` | [Document navigation and reference integrity](../SPECS.md#document-navigation-and-reference-integrity) |
| [posts.md](posts.md) | `@maquinista-dev/manifold/content`, `@maquinista-dev/manifold/verify` | [Published content](../SPECS.md#published-content), [Check classification](../SPECS.md#check-classification) |
| [render.md](render.md) | `@maquinista-dev/manifold/render` | [Renderers and the component registry](../SPECS.md#renderers-and-the-component-registry), [The feed-sanitiser boundary](../SPECS.md#the-feed-sanitiser-boundary) |
| [tools.md](tools.md) | `@maquinista-dev/manifold/tools`, `@maquinista-dev/manifold/themes`, `bin.manifold` | [Additive tooling, opt-in integration, and theme boundaries](../SPECS.md#additive-tooling-opt-in-integration-and-theme-boundaries) |
| [themes.md](themes.md) | `@maquinista-dev/manifold/themes/Head.astro`, `/themes/ledger/*`, `/themes/harbor/*` | [Additive tooling, opt-in integration, and theme boundaries](../SPECS.md#additive-tooling-opt-in-integration-and-theme-boundaries) |
| [astro.md](astro.md) | `@maquinista-dev/manifold/astro` | [Additive tooling, opt-in integration, and theme boundaries](../SPECS.md#additive-tooling-opt-in-integration-and-theme-boundaries) |
