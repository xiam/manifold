# Optional packaged themes (`ledger` and `harbor`)

`@maquinista-dev/manifold` ships two optional, self-hosted documentation themes
(`ledger` and `harbor`) plus a shared `<head>` metadata component (`Head.astro`).
Both themes implement the shared prop contract in
[`@maquinista-dev/manifold/themes`](tools.md#shared-presentation-contract-maquinista-devmanifoldthemes)
with zero remote font, CSS, or script fetches.

Using a packaged theme is strictly opt-in: core manifold subpaths
(`/content`, `/metadata`, `/render`, `/surfaces`, `/verify`) remain layout-free,
and custom themes remain first-class.

The contract and boundaries are in
[SPECS.md](../SPECS.md#additive-tooling-opt-in-integration-and-theme-boundaries).
For visual alignment, layout patterns, and verification guidelines when
creating a custom or new packaged theme, see the
[theme authoring style guide](../manual/theme-guide.md).

## Exported paths

- `@maquinista-dev/manifold/themes/Head.astro` — renders `<meta>`, `<title>`,
  canonical `<link>`, Open Graph, `twitter:card`, and serialized JSON-LD from a
  `PageHead` prop.
- `@maquinista-dev/manifold/themes/ledger/{Landing.astro,DocumentLayout.astro,Note.astro,Diagram.astro,Figure.astro,theme.css}` —
  light serif book-page layout (`40rem` centered prose inside a `56rem` wide
  track for code, tables, diagrams, figures, and index) with self-hosted Source
  Serif 4 and IBM Plex Mono Latin `.woff2` fonts and built-in
  progressive-enhancement click-to-copy code buttons (`CODE_COPY_SCRIPT`).
- `@maquinista-dev/manifold/themes/harbor/{Landing.astro,DocumentLayout.astro,Note.astro,Diagram.astro,Figure.astro,theme.css}` —
  dark sans-serif manual layout (`680px` prose inside an `820px` reading column
  with a navigation sidebar and right-hand table of contents rail), self-hosted
  Inter and JetBrains Mono Latin `.woff2` fonts, and built-in
  progressive-enhancement click-to-copy code buttons (`CODE_COPY_SCRIPT`).

Each theme also ships its internal layout helpers (`Contents.astro` and
`Index.astro` for `ledger`; `NavTree.astro` and `TocList.astro` for `harbor`)
inside the package directory alongside `theme.css` and `fonts/`.

## Prop contract and prefix behavior

Both themes accept `LandingProps`, `DocumentLayoutProps`, `NoteProps`,
`DiagramProps`, and `FigureProps` from `@maquinista-dev/manifold/themes`:

```ts
const site: PublishingSite = {
  site: 'https://docs.example',
  base: '/kestrel',
  title: 'Kestrel',
  description: 'A small documentation site.',
  lang: 'en',
  contentLicense: {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    summary: ['Documentation is licensed under CC BY 4.0.'],
  },
};

const landing: Landing = {
  title: 'Kestrel',
  description: site.description,
  eyebrow: 'Documentation',
  headline: 'Build small, inspectable tools',
  lede: 'Self-hosted documentation with zero runtime JavaScript.',
  primary: { label: 'Quick start', href: '/guides/quick-start/' },
  secondary: { label: 'Reference', href: '/reference/overview/' },
  install: { label: 'Install', command: 'pnpm add @maquinista-dev/manifold' },
  features: [{ title: 'Self-hosted', body: 'Fonts and styles ship locally.' }],
  closing: {
    heading: 'Next steps',
    body: 'Read the reference.',
    link: { label: 'reference', href: '/reference/overview/' },
  },
};

const requiredLandingStrings: string[] = [
  landing.install.label,
  landing.closing.heading,
  landing.closing.body,
];

const head: PageHead = {
  documentTitle: site.title,
  description: landing.description,
  discovery: buildDocumentDiscovery({
    page: {
      url: new URL(joinBase(site.base, '/'), site.site),
      title: '',
      description: landing.description,
    },
    structuredData: {
      type: 'WebPage',
      document: { title: landing.title, description: landing.description },
    },
    site,
  }),
};

const landingProps: LandingProps = { head, landing, site };
```

- **Authored-content parity:** `DocumentLayout.astro` wraps `<slot />` in
  exactly one `<article data-authored-content>` region in both `ledger` and
  `harbor`. `Note`, `Diagram`, and `Figure` preserve authored words verbatim;
  `Diagram` renders static SVGs via `<img>` (never inline `<svg>`); `Figure`
  validates non-empty `alt` and `caption` at build time through `figureWords`.
- **Same-origin prefixing, external links preserved:** Every site-root link and
  asset passes through `themeSiteHref(base, href)` (`page.site.base` /
  `site.base` for layouts, and `base ?? import.meta.env.BASE_URL` for
  `<Diagram>`). External URLs such as `page.site.contentLicense.url` and
  external catalog `StaticResource` destinations are preserved verbatim without
  prefix rewriting.

```ts
const local = themeSiteHref('/kestrel', '/guides/quick-start/'); // '/kestrel/guides/quick-start/'
const external = themeSiteHref('/kestrel', 'https://creativecommons.org/licenses/by/4.0/');
const diagramId = diagramDescriptionId('/diagrams/flow.svg');
const validated = figureWords({ alt: 'Pipeline diagram', caption: 'Build stages' });
```

## Licensing and bundled fonts

The package itself remains MIT-licensed (`LICENSE`). Bundled theme fonts are
licensed under the SIL Open Font License 1.1 (`OFL-1.1`), summarized in the
package's `NOTICE` file, with each upstream license text and provenance record
shipped alongside the `.woff2` files under `themes/{ledger,harbor}/fonts/`.
