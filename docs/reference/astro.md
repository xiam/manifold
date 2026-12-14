# Optional Astro integration and route helpers (`@maquinista-dev/manifold/astro`)

`@maquinista-dev/manifold/astro` provides an opt-in Astro integration
(`manifoldDocs`) and thin explicit-route/page helpers so documentation sites
can configure `site`/`base`, Prism highlighting, optional caller-supplied math,
machine surfaces, and document/landing routes without duplicating boilerplate.

This additive subpath sits outside the five I/O-free core subpaths
(`/content`, `/metadata`, `/render`, `/surfaces`, `/verify`) and adds no
`peerDependencies`. All shared page-prop types (`DocumentPage`, `LandingProps`,
`DocumentLayoutProps`, `ThemeComponents`) are imported directly from
`@maquinista-dev/manifold/themes`.

The contract and boundaries are in
[SPECS.md](../SPECS.md#additive-tooling-opt-in-integration-and-theme-boundaries).

## Integration (`manifoldDocs`) and fixed-surface alignment

`manifoldDocs(options)` validates `site` and `base` via `normalizeBase`
(refusing percent-escaped prefixes before build), sets Prism syntax highlighting
(`{ type: 'prism', excludeLangs: ['mermaid'] }`) unless overridden, optionally
wires caller-supplied `math: { unified, remarkMath, rehypeKatex }`, and exposes
`virtual:manifold/docs-context`.

- **Context-only default:** When `routes` is omitted, `false`, or `{}`,
  `manifoldDocs` injects zero routes and places zero restrictions on
  `src/pages/`.
- **Opt-in routes:** `routes: true` enables all six standard routes
  (`landing`, `documents`, `sources`, `llms`, `llmsFull`, `robots`); an object
  enables only keys set to `true`.
- **Fail-closed collision boundaries:**
  - Static `src/pages/` routes coexist cleanly whenever emitted URLs and output
    file claims are disjoint; any overlap with an enabled fixed endpoint or
    catalog document/source fails the build naming both routes and the path.
  - Dynamic `src/pages/` routes fail closed at setup when `routes.documents` or
    `routes.sources` is enabled. When only fixed routes are enabled, a dynamic
    route coexists if disjoint and fails closed if its pattern can match any
    enabled fixed URL path or emitted output-file claim (such as `/index.html`
    for `landing`).

```ts
const docsIntegration = manifoldDocs({
  site: site.site,
  base: site.base,
  entry: './src/manifold.ts',
  routes: { landing: true, documents: true, sources: true, llms: true, llmsFull: true, robots: true },
});

const fixedSurfaces = expectedFixedSurfaces(
  { landing: true, documents: true, sources: true, llms: true, llmsFull: true, robots: true },
  { sitemap: true },
);
```

## Typed consumer entry (`ManifoldDocsEntry`)

The consumer's `entry` module exports a `ManifoldDocsEntry` (default or named
`entry`) requiring `components: ComponentRegistry` so both explicit handlers
and the injected `llmsFull` route always apply MDX component text fallbacks:

```ts
const docsEntry: ManifoldDocsEntry<PublishedDocument, unknown> = {
  site,
  loadSite,
  components,
  collectionTitles: { guides: 'Guides' },
  schemaTypes: { guides: 'TechArticle' },
  landing,
};
```

## Explicit-route helpers

Sites keeping visible `src/pages/*` routes (or using the escape hatch by
disabling `routes.documents` / `routes.sources`) can call the same helpers
directly so machine surfaces stay byte-identical to injected routes:

```ts
const surfaces = createSurfaceHandlers({
  loadSite,
  site,
  components,
  collectionTitles: { guides: 'Guides' },
});

const landingProps: LandingProps = createLandingProps({ landing, site });

function buildPage(
  catalog: DocumentCatalog<PublishedDocument>,
  navigation: Navigation<PublishedDocument>,
): DocumentPage<PublishedDocument> {
  return createDocumentPageProps({
    catalog,
    navigation,
    identity: { collection: 'guides', id: 'start' },
    headings: [{ depth: 2, slug: 'overview', text: 'Overview' }],
    site,
    collectionTitles: { guides: 'Guides' },
    schemaTypes: { guides: 'TechArticle' },
  });
}
```
