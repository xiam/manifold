# Theme authoring style guide

This guide directs anyone creating a custom Manifold theme
(`manifold init --theme custom`) or a new packaged theme so the result stays
aligned with Manifold's design vision, visual restraint, and technical
guarantees.

Read this alongside the two neighboring docs:

- [design.md](design.md) owns the **hard structural contract** (the five Astro
  components, the single `<article data-authored-content>` region, verbatim
  prop rendering, and data-driven URLs and metadata).
- [standards.md](standards.md) owns **content-authoring standards** for site
  builders using a theme (landing copy budgets, table columns, shell command
  wrapping, and the customization ladder).
- [themes.md](../reference/themes.md) owns the **public API and licensing
  reference** (`@maquinista-dev/manifold/themes`, `themeSiteHref`,
  `diagramDescriptionId`, `figureWords`, `CODE_COPY_SCRIPT`, and font notices).

## Manifold's design vision

Every Manifold template — whether light book-page serif (`ledger`), dark
technical manual (`harbor`), or a custom brand shell — should embody four
principles:

1. **Reading-first editorial calm.** Documentation is a tool for thinking and
   building, not a marketing brochure or an application dashboard. Let
   generous whitespace, quiet grounds, hairlines, and typographic scale carry
   the hierarchy instead of heavy cards, gradients, or decorative chrome.
2. **Authoritative, portable content.** A theme frames writing without
   rewriting, hiding, or distorting it. Swapping themes must never alter a
   single authored word, heading ID, route URL, or machine surface
   (`/llms.txt`, `/llms-full.txt`, raw sources, feeds).
3. **Fast, inspectable, self-contained craft.** Built sites ship static HTML,
   CSS, self-hosted assets, and build-time-rendered mathematics, diagrams, and
   images. Pages make zero off-origin resource fetches and run no rendering
   runtime or framework JavaScript.
4. **Honest technical ergonomics.** Give narrative prose a comfortable reading
   measure while giving code blocks, wide tables, diagrams, figures, and
   indexes room to breathe. Keep keyboard navigation, screen-reader semantics,
   and `390px` phone layouts first-class.

### What does not align with Manifold's vision

Avoid these patterns when authoring a theme:

- **Client-side JS frameworks or runtime renderers** (React/Vue hydration,
  client-side KaTeX/Mermaid, scroll-spy TOC scripts, JS lightboxes, or custom
  ad-hoc `<script>` tags).
- **Third-party CDN fetches** (Google Fonts, remote icon packs, external
  analytics, or off-origin CSS/image assets).
- **Inline `<svg>` clutter inside `<article data-authored-content>`** (which
  also fails `manifold verify`'s static diagram guard).
- **Hard-coded prose or marketing copy inside Astro layouts** (landing copy
  belongs in `src/landing.ts`; site identity belongs in `PublishingSite`).
- **Low-contrast muted text or accent-washed prose** (decorative grey-on-grey
  labels, light grey syntax comments, or accent background fills behind reading
  text).
- **Loud hero gimmicks that crowd out documentation** or mobile layouts where
  navigation pushes the page `<h1>` far below the fold.

## Color, contrast, and surfaces

- **Minimum contrast (`>= 4.5:1` WCAG AA):** verify every text role against
  every surface it sits on — page ground, callout panels, inline code chips,
  fenced code blocks, Prism syntax tokens, captions, table headers, and muted
  metadata chrome.
- **Restrained palette:** pick one quiet ground, one ink hierarchy (primary
  ink, soft/secondary ink, muted chrome, hairlines), and **one primary
  accent**. Reserve accent fills for a primary CTA button whose label uses the
  high-contrast ground color; use the accent elsewhere only for links, active
  markers, numbers, and small-caps labels.
- **Light media plates on dark themes:** static diagrams and figures are
  commonly authored dark-on-light. On a dark theme, place **only the `<img>`**
  on a light plate (`--plate`) and keep `<figcaption>` and
  `.diagram-description` on the page ground where their text contrast passes:

<!-- manual:excerpt from="packages/engine/themes/harbor/theme.css" -->
```css
.hb-diagram, .hb-figure { margin: 2rem 0; }
.hb-diagram img, .hb-figure img {
  display: block;
  max-width: 100%;
  height: auto;
  padding: 16px;
  background: var(--plate);
  border: 1px solid var(--hairline);
  border-radius: 8px;
}
```

- **Focus and anchor ergonomics:** provide a crisp `:focus-visible` outline on
  every interactive element (links, `<summary>` toggles, copy buttons) and set
  `scroll-margin-top` on anchored headings (`h2`, `h3`, `h4`) inside
  `[data-authored-content]` so fragment jumps never clip at the viewport edge.

## Typography, fonts, and technical text

- **Self-hosted `.woff2` fonts only:** bundle font files beside `theme.css` via
  relative `@font-face` URLs (zero remote font fetches). Ship upstream license
  texts and provenance notes alongside any bundled fonts, and list them in
  `NOTICE` for packaged themes ([themes.md](../reference/themes.md#licensing-and-bundled-fonts)).
- **Explicit font-face discipline:** set `font-synthesis: none` on `body` so
  browsers never fake missing italic or bold weights. Only declare weights and
  styles you actually bundle, and choose a deliberate ligature policy: disable
  contextual/code ligatures on monospace (`font-variant-ligatures: none`) so
  flags like `--config` and operators like `->` render literally.
- **Technical text rules inside authored content:**
  - Set `hyphens: none` on `[data-authored-content]` so technical identifiers
    and prose do not break awkwardly across lines.
  - Preserve exact literal casing on inline code inside small-caps or
    uppercase table headers (`th code`), and prevent table cell code tokens
    from shattering mid-word across narrow columns:

<!-- manual:excerpt from="packages/engine/themes/ledger/theme.css" -->
```css
th code { font-variant-caps: normal; text-transform: none; letter-spacing: 0; }
```

<!-- manual:excerpt from="packages/engine/themes/ledger/theme.css" -->
```css
table :not(pre) > code {
  overflow-wrap: normal;
  word-break: normal;
  white-space: nowrap;
}
```

## Measure split and responsive layout patterns

Long technical paragraphs lose readability past ~65–72 characters per line
(`~640–680px`), while code blocks, multi-column tables, diagrams, figures, and
full-site indexes feel cramped inside that same box on `1280px–1440px+`
monitors. Separate prose measure from wide technical objects using one of
Manifold's two proven patterns:

### Pattern A: shared left axis (sidebar + rail manuals)

When a theme uses a left navigation sidebar and a right `On this page` rail
(`harbor`), keep one crisp left reading edge. Cap `.hb-head`, prose blocks,
callouts, footnotes, and `.katex-display` at `--prose` (`680px`) inside a wider
`--measure` (`820px`) reading column that uses `minmax(0, var(--measure))` so
it shrinks cleanly at `1280px` without colliding with the sticky TOC rail:

<!-- manual:excerpt from="packages/engine/themes/harbor/theme.css" -->
```css
.hb-main { min-width: 0; padding: 40px 40px 64px; border-left: 1px solid var(--hairline); }
.hb-head { max-width: var(--prose); min-width: 0; }
.hb-toc, .hb-body { max-width: var(--measure); min-width: 0; }
.hb-body [data-authored-content] > :is(p, ul, ol, blockquote, h2, h3, h4, h5, h6, hr, .hb-note, .footnotes, .katex-display) {
  max-width: var(--prose);
}
```

### Pattern B: symmetric 3-track breakout grid (single-column editorial layouts)

When a theme has no persistent sidebars (`ledger`), center `--measure`
(`40rem`) prose inside a `--measure-wide` (`56rem`) 3-track grid and let wide
objects break out symmetrically. Always include the **explicit default
`grid-column: prose; min-width: 0;` rule** on all direct children so ordinary
authored elements (including headings, lists, blockquotes, and display math)
stay full-width when the outer `minmax(0, 1fr)` tracks collapse to `0px` on
mobile:

<!-- manual:excerpt from="packages/engine/themes/ledger/theme.css" -->
```css
.lg-page { max-width: calc(var(--measure-wide) + 2rem); margin: 0 auto; padding: 2.5rem 1rem 4rem; }
.lg-page:not(.lg-landing),
.lg-page:not(.lg-landing) [data-authored-content] {
  display: grid;
  grid-template-columns: [wide-start] minmax(0, 1fr) [prose-start] min(var(--measure), 100%) [prose-end] minmax(0, 1fr) [wide-end];
}
.lg-page:not(.lg-landing) > *,
.lg-page:not(.lg-landing) [data-authored-content] > * {
  grid-column: prose;
  min-width: 0;
}
.lg-page:not(.lg-landing) > [data-authored-content],
.lg-page:not(.lg-landing) > .lg-index,
.lg-page:not(.lg-landing) [data-authored-content] > pre,
.lg-page:not(.lg-landing) [data-authored-content] > .mf-code-wrap,
.lg-page:not(.lg-landing) [data-authored-content] > table,
.lg-page:not(.lg-landing) [data-authored-content] > .lg-diagram,
.lg-page:not(.lg-landing) [data-authored-content] > .lg-figure {
  grid-column: wide;
}
.lg-page:not(.lg-landing) [data-authored-content] > table {
  margin-inline: auto;
}
```

### Design tokens for consumer overrides

Expose your core colors and layout dimensions as `:root` CSS custom properties
(for example `--measure`, `--prose` or `--measure-wide`, ground/ink/rule/accent
tokens) so sites adopting your theme can tune brand colors or width on rung 1
of the [customization ladder](standards.md#theme-customization-ladder) without
forking templates.

## Overflow containment, adaptive landing grids, and zero-JS navigation

- **All-viewport horizontal table scrolling:** apply scroll containment
  unconditionally outside mobile-only `@media` queries so an 8-column table
  never widens the document or collides with a desktop rail, while a narrow
  2-column table stays at its natural width (`width: max-content; max-width:
  100%`). Add subtle CSS scroll shadows (`background-attachment: local, scroll`)
  on overflowing tables, code blocks, and tall sidebars:

<!-- manual:excerpt from="packages/engine/themes/ledger/theme.css" -->
```css
table {
  display: block;
  width: max-content;
  max-width: 100%;
  margin: 1.5em 0;
  border-collapse: collapse;
  border-top: 2px solid var(--ink);
  border-bottom: 2px solid var(--ink);
  font-size: 17px;
  line-height: 1.45;
  font-variant-numeric: lining-nums tabular-nums;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  background:
    linear-gradient(to right, var(--paper) 30%, rgb(251 247 239 / 0)) left center / 24px 100% no-repeat local,
    linear-gradient(to left, var(--paper) 30%, rgb(251 247 239 / 0)) right center / 24px 100% no-repeat local,
    radial-gradient(farthest-side at 0 50%, rgb(43 34 24 / .16), rgb(43 34 24 / 0)) left center / 10px 100% no-repeat scroll,
    radial-gradient(farthest-side at 100% 50%, rgb(43 34 24 / .16), rgb(43 34 24 / 0)) right center / 10px 100% no-repeat scroll;
}
```

- **Adaptive landing feature grids:** expose `data-feature-count={String(landing.features.length)}`
  on the feature container. Both packaged themes default to 3 desktop columns
  with explicit overrides for `1`, `2`, and `4`, producing balanced rows for
  **`1`, `2`, `3`, `4`, and `6`** features and collapsing cleanly to one column
  on narrow viewports:

<!-- manual:excerpt from="packages/engine/themes/harbor/theme.css" -->
```css
.hb-features {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 32px;
  padding: 0 0 56px;
}
.hb-features[data-feature-count='1'] { grid-template-columns: minmax(0, 1fr); }
.hb-features[data-feature-count='2'],
.hb-features[data-feature-count='4'] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
```

  Other counts are **not** automatically orphan-free under those base rules
  (for example, `5` features render `3+2` and `7` features render `3+3+1`).
  Either stay within `1`, `2`, `3`, `4`, or `6` features or add and test
  explicit rules for your target count.

- **Zero-JS mobile navigation and decorative glyphs:** when collapsing a
  sidebar on mobile with `<details>`, gate **both** hiding the `<summary>`
  toggle and forcing `::details-content` visible inside
  `@supports selector(::details-content)` so older browsers never lose the
  toggle while hiding the nav links. Always attach empty CSS alt text
  (`content: '▸' / ''`) to decorative pseudo-element glyphs so screen readers
  do not announce literal triangle characters:

<!-- manual:excerpt from="packages/engine/themes/harbor/theme.css" -->
```css
.hb-nav-toggle::-webkit-details-marker { display: none; }
.hb-nav-toggle::before { content: '▸' / ''; color: var(--accent); font-size: 12px; }
.hb-nav-disclosure[open] > .hb-nav-toggle { margin-bottom: 12px; }
.hb-nav-disclosure[open] > .hb-nav-toggle::before { content: '▾' / ''; }
.hb-nav-toggle:hover { border-color: var(--rule); }
.hb-nav-toggle:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (min-width: 720px) {
  @supports selector(::details-content) {
    .hb-nav-disclosure > .hb-nav-toggle { display: none; }
    .hb-nav-disclosure::details-content {
      content-visibility: visible;
      display: block;
    }
  }
}
```

## Progressive enhancement, copy buttons, and zero-inline-SVG discipline

- **Zero inline `<svg>` in authored content:** never emit inline `<svg>`
  elements inside `<article data-authored-content>` (including inside `<Note>`
  or enhanced code blocks). Diagrams and SVG figures are always static `<img>`
  elements; UI icons belong in CSS via `mask` + a `data:image/svg+xml` URI:

<!-- manual:excerpt from="packages/engine/themes/harbor/theme.css" -->
```css
.hb-note > strong::before {
  content: '';
  flex: none;
  width: 14px;
  height: 14px;
  background: currentColor;
  -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0Zm1 12H7V7h2v5Zm0-7H7V3h2v2Z'/%3E%3C/svg%3E") center / contain no-repeat;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0Zm1 12H7V7h2v5Zm0-7H7V3h2v2Z'/%3E%3C/svg%3E") center / contain no-repeat;
}
```

- **Theme script policy vs. `manifold verify` guard coverage:**
  - **Recommended theme policy:** custom themes emit **zero executable
    JavaScript by default** — no extra `<script>` tags and no inline `on*`
    event-handler attributes such as `onclick`, `onload`, or `onerror`
    (`Head.astro` emits only `<script type="application/ld+json">`). The sole
    recommended client-side enhancement is Manifold's exact canonical inline
    copy-code script imported from `@maquinista-dev/manifold/themes`:

<!-- manual:excerpt from="packages/engine/themes/harbor/DocumentLayout.astro" -->
```astro
      </main>
    </div>
    <script is:inline data-manifold-copy set:html={CODE_COPY_SCRIPT} />
  </body>
</html>
```

  - **What `manifold verify` checks (and does not check):** the three client-script
    guards (`typeset-math`, `diagrams`, and `images`) run on published document
    pages **only when** mathematics, diagrams, or images are present on that
    page — they admit only JSON-LD and the exact verbatim `CODE_COPY_SCRIPT`
    (`isAllowedThemeScript`), and they do **not** scan the landing page,
    plain text-only document pages, or inline `on*` event-handler attributes.
    Always run the full built-output script and inline event-handler inventory
    below across every route in `dist/`.

- **Non-overlapping copy-button layout:** if your theme adopts
  `CODE_COPY_SCRIPT`, style `.mf-code-wrap` as a 2-column CSS grid
  (`minmax(0, 1fr) auto`) that owns the code block's outer background and
  border while `<pre>` scrolls strictly inside column 1 and `.mf-copy-btn` sits
  in column 2. Never float `.mf-copy-btn` with `position: absolute` over a
  scrolling `<pre>`, or long code lines will pass underneath the button:

<!-- manual:excerpt from="packages/engine/themes/ledger/theme.css" -->
```css
/* Progressive-enhancement copy button (CSS mask icons; zero inline <svg>).
   A 2-column grid keeps the copy button outside <pre>'s horizontal scroll
   viewport so scrolling code never runs underneath the button. */
.mf-code-wrap {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  margin: 1.5em 0;
  min-width: 0;
  background: var(--tint);
  border-top: 1px solid var(--rule);
  border-bottom: 1px solid var(--rule);
}
.mf-code-wrap > pre {
  margin: 0;
  min-width: 0;
  border: 0;
}
```

  `CODE_COPY_SCRIPT` preserves static no-JS HTML unchanged, confirms clipboard
  writes before showing `data-copied="true"` / `aria-label="Copied"`, and
  restores `document.activeElement` after its temporary textarea fallback so
  keyboard users can retry without losing focus.

- **Prefix authoring contract:** pass every site-root link and asset in your
  layout and `<Diagram>` components through `themeSiteHref(base, href, origin)`
  from `@maquinista-dev/manifold/themes` so external URLs stay untouched while
  same-origin links stay under a non-root `base`
  ([themes.md](../reference/themes.md#prop-contract-and-prefix-behavior)).

## Theme verification and release checklist

Treat a custom or new packaged theme as ready only after both the **offline
built-output audits** and the **reproducible headless browser checks** pass.
Neither step requires adding a browser dependency to Manifold's CI.

### 1. Offline built-output audits

Build a representative site with your theme into `dist/` and verify:

- [ ] **Manifold verifier (`pnpm run verify`):** passes catalog outputs,
      navigation/structured references, single `<article data-authored-content>`,
      MDX prop survival, landing copy, and conditional math/diagram/image
      checks.
- [ ] **Site-wide `<script>` and inline event-handler inventory (all `.html`
      files in `dist/`):** scan every emitted HTML file — including the
      **landing page** and **plain text-only document pages** outside
      `manifold verify`'s conditional script guards — and confirm both:
      1. every `<script>` is either `type="application/ld+json"` (with no
         `src`) or, if copy buttons are enabled, exactly one canonical
         `isAllowedThemeScript(attribs, body)`, and
      2. zero HTML elements carry executable inline event-handler attributes
         (`on*`, such as `onclick`, `onload`, or `onerror`).
      Verify the audit with a negative fixture containing an inline `onclick`
      handler on a page whose `<script>` tags are all allowed.
- [ ] **Automatic resource-fetch inventory (all `.html` and `.css` files in
      `dist/`):** themes should omit resource-loading embeds (`<iframe>`,
      `<embed>`, `<object>`) by default; confirm zero off-origin/remote URLs in
      any reference that triggers an automatic or deferred browser fetch:
      `<script src>`, non-`canonical` / non-`alternate` `<link href>` and every
      candidate in `<link imagesrcset>` (stylesheets, icons, responsive
      preloads), `<img src>` / `srcset`, `<source src>` / `srcset`,
      `<iframe src>`, `<embed src>`, `<object data>`, `<audio src>`,
      `<video src>` / `poster`, `<track src>`, and CSS `@import` / `url(...)` /
      `image-set(...)` (including `<style>` blocks and inline `style`
      attributes). Verify the audit with both an off-origin `loading="lazy"`
      `<iframe>` placed below the fold and a responsive `<link rel="preload"
      as="image">` whose `href` stays same-origin while a second `imagesrcset`
      candidate points off-origin. Local `data:` URIs (such as CSS mask icons),
      absolute metadata URLs (`<link rel="canonical">`,
      `<link rel="alternate">`, `<meta property="og:url">`, JSON-LD), and
      reader-activated `<a href>` links (external resources, citations, licence
      deeds) are expected and allowed.
- [ ] **Non-root base prefix audit (separate from `manifold verify`):**
      `manifold verify` validates configured catalog references and selected
      attributes, not every chrome link emitted by a layout (for example, an
      unprefixed `Previous` / `Next` pager link). Build your fixture once with
      a non-root base such as `base: '/kestrel'` and scan every emitted `.html`
      and `.css` file across all rendered URL forms — `a[href]`, `link[href]`,
      every candidate in `link[imagesrcset]`, `script[src]`, `img[src]`, every
      candidate in `img[srcset]`, `source[src]`, every candidate in
      `source[srcset]`, `iframe[src]`, `embed[src]`, `object[data]`,
      `audio[src]`, `video[src]`, `video[poster]`, `track[src]`, `action` /
      `formaction`, CSS `@import` (both `url(...)` and quoted-string forms),
      and CSS `url(...)` / `image-set(...)` (including `<style>` blocks and
      inline `style` attributes, excluding `data:` URIs and external origins).
      Resolve each URL against its containing deployed page or stylesheet URL
      and confirm every same-origin pathname stays inside `/kestrel/` (catching,
      for example, an unprefixed pager link, a responsive `<link rel="preload">`
      with a prefixed `href` and an escaping second `imagesrcset` candidate, a
      prefixed `<img>` whose second `srcset` candidate escapes `/kestrel/`, an
      unprefixed `iframe[src]`, or a quoted `@import` outside `/kestrel/`).

### 2. Reproducible headless browser checks

Build a representative test site (such as a copy of `examples/project-site`
wired to your theme) containing:

- a **landing page** with a realistic install command and feature count,
- a **document page** containing ordinary prose, **display math**, a **narrow
  2-column table**, an **overflowing 8-column table**, a `<Figure>`, and a
  **long single-line code block** wider than `820px`, and
- a **diagram page** containing at least one `<Diagram>`.

Serve `dist/` locally (or as a static bundle in a headless browser runner) and
run these four passes at **`1440×900`**, **`1280×800`**, and **`390×844`**:

1. **JS-disabled static pass** (`javaScriptEnabled: false` or response header
   `Content-Security-Policy: script-src 'none'`):
   - Zero `.mf-copy-btn` and `.mf-code-wrap` elements exist in the DOM.
   - Zero document horizontal overflow (`document.documentElement.scrollWidth <=
     document.documentElement.clientWidth`).
   - If your theme opts into `CODE_COPY_SCRIPT`, record the bounding box (`x`,
     `width`) of the full-width overflowing document `<pre>` for parity
     comparison in Pass 2.

2. **JS-enabled rendered geometry & same-origin network pass (every theme):**
   - Zero console errors, zero uncaught page errors, zero failed requests, and
     **every page-initiated network request stays on the served site's origin**
     (or `data:` URI — catching successful off-origin third-party fetches that
     error-only checks miss; complemented by Offline Audit #2 above for
     deferred or below-the-fold lazy resources such as `loading="lazy"`
     embeds).
   - Zero document horizontal overflow on landing, document, and diagram pages,
     and zero inline `<svg>` elements inside `[data-authored-content]`.
   - Ordinary prose (`p`, `h2`) and `.katex-display` hold comfortable measure
     on desktop and retain full usable width (`>= 340px`) on `390×844` mobile
     (proving no child collapsed into a `0px` outer grid track).
   - Wide objects (`<pre>`, wide tables, diagrams, figures) break out cleanly
     without colliding with any right-hand TOC rail at `1280×800` and
     `1440×900`, narrow 2-column tables do not stretch across the full wide
     track, and landing install commands remain readable and contained within
     the viewport.
   - **Script-free custom themes (no `CODE_COPY_SCRIPT`):** confirm zero
     `.mf-copy-btn` and `.mf-code-wrap` elements appear with JavaScript enabled
     and that `<pre>` scrolls cleanly within its column.
   - **When `CODE_COPY_SCRIPT` is enabled:** on the **full-width overflowing
     document code block**, assert `.mf-code-wrap`'s outer `x` and `width`
     match the static no-JS `<pre>` within `<= 2px`. On a `width: fit-content`
     **landing install snippet**, allow the wrapper to widen by the copy-button
     column width so the command stays unclipped, and verify that the install
     box stays contained within the viewport (`scrollWidth <= clientWidth`)
     with `.mf-copy-btn` outside `<pre>`'s scroll viewport.

3. **Scrolled code overlap pass (when `CODE_COPY_SCRIPT` is enabled):**
   - On the overflowing document code block (and landing install snippet when
     it overflows horizontally), set `<pre>.scrollLeft` to `0`, midpoint
     (`Math.round((scrollWidth - clientWidth) / 2)`), and max
     (`scrollWidth - clientWidth`).
   - At all three scroll offsets, assert `preRect.right <= btnRect.left + 0.5`
     and **zero visible character bounding boxes** intersecting
     `.mf-copy-btn`'s rectangle.

4. **Clipboard & keyboard focus pass (when `CODE_COPY_SCRIPT` is enabled):**
   - **Clipboard API success:** activate `.mf-copy-btn` → confirm clipboard
     contents match the code text, `data-copied === 'true'`,
     `aria-label === 'Copied'`, and automatic reset back to `'Copy code'` after
     1.5 seconds.
   - **Forced Clipboard API rejection + fallback success:** stub
     `navigator.clipboard.writeText` to reject and `document.execCommand` to
     return `true`, focus the button (`btn.focus()`), activate via keyboard
     (`Enter` / `Space`), and assert **both** `data-copied === 'true'` /
     `aria-label === 'Copied'` **and** `document.activeElement === btn`.
   - **Forced Clipboard API rejection + fallback failure:** stub
     `document.execCommand` to return `false`, focus and activate via keyboard,
     and assert `data-copied` is **not** set, `aria-label === 'Copy code'`, and
     `document.activeElement === btn` so keyboard retry still works.

<!-- manual:skip reason="illustrative check summary snippet for theme authors" -->
```js
// Example browser listener asserting zero off-origin page-initiated requests
const allowedOrigin = new URL(servedBaseUrl).origin;
page.on('request', (req) => {
  const url = req.url();
  if (url.startsWith('data:')) return;
  if (new URL(url).origin !== allowedOrigin) {
    throw new Error(`off-origin request: ${url}`);
  }
});
```
