# Design: landing data, one layout, and content that designs cannot rewrite

manifold separates content from design: your presentation is ordinary Astro
components and CSS, and manifold hands them typed data. You can adopt one of
the two optional packaged themes (`@maquinista-dev/manifold/themes/ledger` and
`@maquinista-dev/manifold/themes/harbor`) or write your own Astro layouts
against the shared contract (`@maquinista-dev/manifold/themes`).

This chapter shows the split in
[`examples/project-site`](../../examples/project-site/README.md), which renders
one site through both packaged themes: `harbor` (dark, sans-serif, sidebar) and
`ledger` (light paper, serif, one column). Every code block is a verbatim
excerpt checked by `pnpm run check:guide`.

Your site needs one design. The fixture wires both to prove that design and
content really are separate: manifold's CI builds both from identical content
and requires them to agree on everything except presentation.

## Three things a site renders

| What | Content lives in | Design lives in |
|---|---|---|
| the landing page | `src/landing.ts`, typed data (`Landing`) | a `Landing.astro` component (packaged or custom) |
| every document page | `src/content/**`, Markdown and MDX | one shared `DocumentLayout.astro` (packaged or custom) |
| an MDX component | its props, written in the content file | a `Note.astro`, a `Diagram.astro` and a `Figure.astro` |

`<head>` metadata is content, not design, so both packaged themes share
`@maquinista-dev/manifold/themes/Head.astro` ([publishing](publishing.md#page-metadata)).

## The landing page is data plus a bespoke design

A marketing landing page usually wants its own design, unlike any document
page. Its copy is still content. So the copy is a typed object:

<!-- manual:excerpt from="examples/project-site/src/landing.ts" -->
```ts
export const LANDING: Landing = {
  title: 'Kestrel — backups on a schedule',
  description: 'Kestrel schedules local backups from one small configuration file.',
  eyebrow: 'Open source · command line',
  headline: 'Backups that run while you forget about them.',
```

Each design's `Landing.astro` decides how that looks, and neither may hard-code
a sentence of it. Harbor sets the features as hairline-topped columns:

<!-- manual:excerpt from="packages/engine/themes/harbor/Landing.astro" -->
```astro
      <section class="hb-features" data-feature-count={String(landing.features.length)}>
        {landing.features.map((feature) => (
          <article>
            <h2>{feature.title}</h2>
            <p>{feature.body}</p>
          </article>
        ))}
      </section>
```

Ledger sets the same data as a definition list:

<!-- manual:excerpt from="packages/engine/themes/ledger/Landing.astro" -->
```astro
      <dl class="lg-features" data-feature-count={String(landing.features.length)}>
        {landing.features.map((feature) => (
          <div class="lg-feature">
            <dt>{feature.title}</dt>
            <dd>{feature.body}</dd>
          </div>
        ))}
      </dl>
```

Changing the pitch is an edit to `src/landing.ts` only. Redesigning the page is an
edit to `Landing.astro` only. `manifold verify` checks that the landing page
renders the headline, the lede, the install command and every feature title and
body listed in `manifold.verify.ts`, and checks each landing `href` like any
other structured reference.

## Every document shares one layout

Guides, manual chapters and examples all render through one
`DocumentLayout.astro`. It receives one prop, `page`, typed by
`@maquinista-dev/manifold/themes`, and everything in it was settled before the
layout sees it:

<!-- manual:excerpt from="packages/engine/src/themes.ts" -->
```ts
export type DocumentPage<D extends PublishedDocument = PublishedDocument> = {
  readonly head: PageHead;
  readonly site: PublishingSite;
  readonly title: string;
  readonly description: string;
  readonly collectionTitle: string;
  /** `YYYY-MM-DD`, when the document declares `updatedDate`. */
  readonly updated?: string;
  readonly path: string;
  readonly navigation: readonly NavigationItem<D>[];
  readonly breadcrumbs: readonly Breadcrumb[];
  readonly previous?: Link;
  readonly next?: Link;
  readonly toc: readonly TocEntry[];
  readonly resources: readonly ResourceLink[];
  readonly related: readonly Link[];
  readonly sourceHref?: string;
};
```

`createDocumentPageProps` (`@maquinista-dev/manifold/astro`) builds this from
manifold's catalog and navigation: breadcrumbs, previous/next, the table of
contents, resources, related links, the source link and the metadata. A layout
renders the data and decides nothing about content. Which pages exist, their
URLs, order, titles and metadata are fixed before any design runs. That is why
manifold's CI can require both designs to produce the same URLs, `<head>` tags,
heading ids and content/navigation link targets (excluding non-heading
layout-chrome jump anchors outside `<article data-authored-content>`, such as
ledger's `#lg-index` link).

Harbor renders the breadcrumbs as a slash-separated line above the title:

<!-- manual:excerpt from="packages/engine/themes/harbor/DocumentLayout.astro" -->
```astro
          <p class="hb-crumbs">
            {page.breadcrumbs.map((crumb, i) => (
              <span>{i > 0 && ' / '}{crumb.kind === 'document' ? <a href={href(crumb.href)}>{crumb.label}</a> : crumb.label}</span>
            ))}
          </p>
```

Ledger renders the same data as a trail that starts at the site title:

<!-- manual:excerpt from="packages/engine/themes/ledger/DocumentLayout.astro" -->
```astro
      <p class="lg-trail">
        <span>
          <a href={href('/')}>{page.site.title}</a>
          {page.breadcrumbs.map((crumb) => (
            <> › {crumb.kind === 'document' ? <a href={href(crumb.href)}>{crumb.label}</a> : crumb.label}</>
          ))}
        </span>
        <a class="lg-trail-index" href="#lg-index">Index</a>
      </p>
```

Styling, numbering, collapse behaviour and markup are entirely the layout's.

## The rule that binds a design: authored content is not rewritten

One rule constrains the markup. The layout wraps the rendered content in
**exactly one** `<article data-authored-content>`:

<!-- manual:excerpt from="packages/engine/themes/harbor/DocumentLayout.astro" -->
```astro
          <article data-authored-content>
            <slot />
          </article>
```

Everything inside that element, including what an MDX component renders, must
read as the same words in every design. A design chooses elements, classes and
chrome. It never adds, drops or rewords what the author wrote.

Two checks enforce it:

- **Your verification run** (`pnpm run verify`, backed by `manifold verify`)
  fails a page with zero or several authored-content regions. It also fails a
  page that does not render, inside that region, every string prop its source
  passes to an MDX component. So a design's `Note` cannot silently drop or
  replace the author's note. A diagram's `src` and `alt` are attributes, not
  text, so the diagram check compares them instead
  ([diagrams](content.md#diagrams)). The image check does the same for a
  figure's `alt` and for every Markdown image's alt text
  ([images](content.md#images)).
- **manifold's CI** compares the region's visible text across the two designs,
  page by page, and fails when it differs. Your site has one design, so it has
  no second build to compare against. The first check is the one you keep.

## MDX components

Content files import no component. The document route supplies them from the
theme or custom layout you pass in your `ManifoldDocsEntry`:

<!-- manual:excerpt from="packages/engine/src/astro/routes/DocumentRoute.astro" -->
```astro
<DocumentLayout page={page}>
  <Content components={mdxComponents} />
</DocumentLayout>
```

So restyling a note never touches a content file. Each design's `Note.astro`
renders the same props its own way. Harbor:

<!-- manual:excerpt from="packages/engine/themes/harbor/Note.astro" -->
```astro
<aside class="hb-note" data-component="Note">
  {title && <strong>{title}</strong>}
  <p>{note}</p>
</aside>
```

Ledger:

<!-- manual:excerpt from="packages/engine/themes/ledger/Note.astro" -->
```astro
<aside class="lg-note" data-component="Note">
  <p>{title && <strong class="lg-note-title">{title}</strong>} {note}</p>
</aside>
```

`Diagram` works the same way: each design renders the same four props, always
as an `<img>` in a figure and never as inline SVG
([diagrams](content.md#diagrams)). `Figure` too: each design renders Astro's
`<Image>` with the same `alt` in a figure with the same caption, and chooses
its own frame and whether to offer a `srcset` ([images](content.md#images)).
The figure's image file is the one import a content file makes, and it is an
asset, not a component.

The plain-text meaning of the component, used by `/llms-full.txt`, is in the
component registry, not in any design
([content](content.md#markdown-or-mdx)). **A missing fallback fails the build**:
a component used in an `.mdx` file but absent from the registry stops
`/llms-full.txt` from rendering, and the error names the document. Register a
component in the same change that first uses it.

## How the fixture chooses a design

<!-- manual:excerpt from="examples/project-site/astro.config.mjs" -->
```js
const variant = process.env.PROJECT_SITE_VARIANT ?? 'ledger';
```

`astro.config.mjs` passes `entry: \`./src/manifold.${variant}.ts\`` to
`manifoldDocs`, so only the chosen theme's components, fonts, and stylesheet
enter the build. `src/manifold.ledger.ts` wires the packaged `ledger` theme:

<!-- manual:excerpt from="examples/project-site/src/manifold.ledger.ts" -->
```ts
import Landing from '@maquinista-dev/manifold/themes/ledger/Landing.astro';
import DocumentLayout from '@maquinista-dev/manifold/themes/ledger/DocumentLayout.astro';
import Note from '@maquinista-dev/manifold/themes/ledger/Note.astro';
import Diagram from '@maquinista-dev/manifold/themes/ledger/Diagram.astro';
import Figure from '@maquinista-dev/manifold/themes/ledger/Figure.astro';
import { createKestrelEntry } from './manifold-base.ts';
```

A site with one design wires one `src/manifold.ts` directly (as `manifold init`
generates) — importing either a packaged theme (`ledger` or `harbor`) or its own
local Astro components typed against `@maquinista-dev/manifold/themes` (`--theme custom`).
For recommended theme selection, copy budgets, table/code discipline, and the
customization ladder, see [standards](standards.md). If you are building a
custom or new packaged theme, follow [the theme authoring style
guide](theme-guide.md) to align with Manifold's design vision and visual
invariants.

## What a design may and may not do

| A design may | A design may not |
|---|---|
| choose any markup, classes, CSS and fonts | add, drop or reword text inside `<article data-authored-content>` |
| render navigation, breadcrumbs, the TOC and resources however it likes, or not at all | invent URLs, reorder pages, or change titles and metadata: those come from data |
| render an MDX component's props in its own elements | ignore a prop the author wrote |
| give the landing page a completely different look | hard-code landing copy that belongs in `src/landing.ts` |
