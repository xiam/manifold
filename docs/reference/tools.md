# Tooling, verification runner, and theme contract

`@maquinista-dev/manifold/tools` and `@maquinista-dev/manifold/themes`, plus the
`manifold` CLI binary (`bin.manifold`). These additive surfaces sit outside the
five I/O-free core subpaths (`/content`, `/metadata`, `/render`, `/surfaces`,
`/verify`), which never import them.

The contract and boundaries are in
[SPECS.md](../SPECS.md#additive-tooling-opt-in-integration-and-theme-boundaries).

## Verifier configuration (`ManifoldVerifyConfig`)

Because Astro's `astro:content` virtual module is unavailable to a post-build
Node CLI, `manifold verify` loads a Node-loadable `manifold.verify.ts` (or
`.mts`/`.mjs`/`.js`, or `--config <path>`) importing the site's pure non-Astro
modules so Astro and the CLI agree on every URL, schema, and reference by
construction. If the config or any required field is absent, `manifold verify`
exits visibly with code `2`.

```ts
const COLLECTIONS = ['guides'] as const;
const schema = documentSchema();

const components: ComponentRegistry = {
  Note: {
    textFallback: ({ title, note }) => `[note${title ? `: ${title}` : ''}] ${note ?? ''}`.trim(),
    htmlFallback: null,
    feedElement: 'aside',
  },
};

const verifyConfig: ManifoldVerifyConfig<(typeof COLLECTIONS)[number], DocumentEntry, PublishedDocument> = {
  collections: COLLECTIONS,
  schema,
  buildCatalog: (entries) =>
    buildDocumentCatalog({
      site: 'https://example.org',
      collections: COLLECTIONS.map((collection) => ({
        collection,
        documents: entries[collection].map((entry) => normalizeDocument(collection, entry)),
      })),
      resolvePath: (doc) => `/${doc.collection}/${doc.id}/`,
      resolveSource: (doc) => ({ path: `/${doc.collection}/${doc.id}${doc.sourceFormat}`, body: doc.body }),
    }),
  buildNavigation: (catalog) => buildNavigation(catalog, [{ kind: 'document', collection: 'guides', id: 'start' }]),
  components,
  fixedSurfaces: ['index.html', 'llms.txt', 'llms-full.txt', 'robots.txt'],
};
```

## Programmatic verification

`loadMarkdownCollections` loads Markdown/MDX files matching Astro's `glob`
loader semantics, and `verifyDocumentSite` runs `@maquinista-dev/manifold/verify`
checks, exact catalog-derived canonical URL and single
`<article data-authored-content>` checks, MDX prop rendering checks, and
automatic structural checks for mathematics, static diagrams/inert SVGs, local
images, and Typst provenance (or strict per-page manifests when supplied).

```ts
async function checkBuiltSite(root: string) {
  const entries = await loadMarkdownCollections({ root, collections: COLLECTIONS, schema });
  const { findings, summary } = await verifyDocumentSite(verifyConfig, { root, entries });
  return { findings, summary };
}
```

## CLI commands (`manifold`)

- `manifold init <dir> --archive <path.tgz> [--theme ledger|harbor|custom] [--title <name>] [--site <origin>] [--base <prefix>] [--math] [--absolute-archive] [--force]`:
  scaffolds a clean-room Astro documentation site using Node built-ins only
  (zero third-party runtime dependencies on the `init` path), reading every pin
  from the selected `--archive` bytes (`package.json` and `consumer-pins.json`)
  and writing a relative `file:` locator to that archive (or absolute with
  `--absolute-archive`). Archive-distributed (`private: true`) builds require
  `--archive` and fail before writing any files if it is omitted.
- `manifold upgrade <archive.tgz> [--root <dir>] [--sha256 <hex>] [--integrity <sha512-...>] [--absolute-archive] [--dry-run] [--no-resolve] [--keep-on-error]`:
  verifies candidate archive SHA-256 / SHA-512 digests against explicit flags
  and/or adjacent `SHA256SUMS` / `SHA512SUMS` / `archive.json` sidecars and
  confirms a standalone lockfile layout (refusing nested workspace packages
  without a local `pnpm-workspace.yaml`, workspace roots declaring `packages`,
  branch lockfiles via `gitBranchLockfile`, or redirected/disabled lockfiles)
  before mutating any consumer file, updates
  pins in their existing dependency sections from the verified archive's
  `consumer-pins.json`, verifies that active `pnpm --version` matches the
  archive's declared `resolver` before running `pnpm install --lockfile-only`,
  validates `checkStandaloneGraph` and exact lock-artifact path + SHA-512
  integrity binding, and rolls back `package.json` and `pnpm-lock.yaml`
  (including removing a previously absent lockfile) on failure.
- `manifold verify [--config <path>] [--dist <dir>] [--root <dir>]`: exits `0`
  on clean build, `1` on verification findings, `2` on usage or missing/invalid
  config.
- `manifold figures <bootstrap|verify|build|check> [--root <dir>] [--raw <dir>]`:
  runs the locked offline Typst figure toolchain (`figures/lock.json`,
  `figures/figures.json`, packaged `flattenSvg`, `svgAssetFindings`,
  `diagrams/provenance.json`). By default, provenance binds `typst.normalizer`
  to `{ id: "@maquinista-dev/manifold/tools/flatten-svg", sha256 }` computed
  from the executing packaged normalizer module (`dist/tools/flatten-svg.js`).
  Existing `diagrams/provenance.json` files migrate cleanly by running
  `manifold figures build`.

```ts
async function scaffoldAndUpgrade(dir: string, archive: string) {
  const created = await initSite({ dir, archive, theme: 'ledger', site: 'https://docs.example', base: '/kestrel', math: true });
  const preview = await upgradeSite({ root: created.dir, archive, dryRun: true });
  return { created, preview };
}
```

## Shared presentation contract (`@maquinista-dev/manifold/themes`)

Pure TypeScript types (`PageHead`, `Link`, `Landing`, `LandingProps`,
`ResourceLink`, `DocumentPage`, `DocumentLayoutProps`, `NoteProps`,
`DiagramProps`, `FigureProps`, `ThemeComponents`) and small pure helpers
shared across custom layouts, `/astro`, and optional packaged themes:

```ts
const href = themeSiteHref('/docs', '/guides/start/'); // '/docs/guides/start/'
const external = themeSiteHref('/docs', 'https://creativecommons.org/licenses/by/4.0/');
const descId = diagramDescriptionId('/diagrams/flow.svg');
const words = figureWords({ alt: 'System overview', caption: 'Architecture' });
```
