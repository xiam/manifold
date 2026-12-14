# Design and authoring standards for manifold sites

Manifold's packaged themes (`ledger` and `harbor`) guarantee zero remote
fetches, static build-time rendering for math, diagrams, and images, readable
contrast, and overflow containment across desktop and mobile screens. Their only
client-side JavaScript is one tiny, self-contained inline progressive-enhancement
script (`data-manifold-copy`) that attaches click-to-copy icon buttons to code
blocks without modifying server-rendered HTML or `/llms-full.txt`. Good CSS
prevents broken layouts, but clear information architecture and disciplined
content copy still depend on the author.

This guide records the recommended standards distilled from building and
visually reviewing real documentation sites on both packaged themes.

## Choosing a packaged theme

Pick one theme based on the shape of your documentation rather than taste alone:

| Theme | Best for | Chrome & navigation | Reading measure |
|---|---|---|---|
| **`ledger`** | Compact manuals, narrative guides, books, specifications (roughly 5–20 pages) | Light paper, serif body (`Source Serif 4`), breadcrumb running head with `#lg-index` jump link, auto-numbered page TOC, full index at page foot | `40rem` (`~640px`) centered prose inside a `56rem` (`~896px`) wide track for code, tables, diagrams, figures, and foot index |
| **`harbor`** | Multi-section technical manuals, API references, adapter/driver docs (roughly 15–60+ pages) | Dark slate, sans-serif body (`Inter`), sticky left sidebar (collapsible zero-JS disclosure on mobile), right-rail `On this page` TOC at `>= 1280px` | `680px` prose (`--prose`) inside an `820px` reading column (`--measure`, shared left edge) between `272px` sidebar and `220px` TOC rail |

If your site needs a bespoke brand shell, start with `manifold init --theme custom`
and implement the five components of `@maquinista-dev/manifold/themes` directly
([design](design.md)).

## Landing page standards

Landing copy is typed data (`src/landing.ts`). Both packaged themes consume the
exact same fields, so following one copy budget keeps both themes balanced.

### Title without repeating the site name

`createLandingProps` composes `<title>` and `og:title` from `landing.title` and
`site.title`:

- If `landing.title` equals `site.title`, or begins with `${site.title} — `
  (em-dash separator), it is emitted once without appending ` — ${site.title}`.
- Any other title (including plain prefixes such as `Kestrel Notes` when
  `site.title` is `Kestrel`) appends ` — ${site.title}`.

Prefer either the bare project name (`'Kestrel'`) or a short tagline with an em
dash (`'Kestrel — backups on a schedule'`).

### Feature count and copy budget

Both packaged themes adapt their desktop feature grid automatically:

- **1 feature:** single full-width column.
- **2 or 4 features:** balanced 2-column grid (2×1 or 2×2 — no 3+1 orphan row).
- **3 or 6 features:** balanced 3-column grid (3×1 or 3×2).

Recommended budget:

- **Count:** **3 or 4 features** for most developer tools. Avoid 5 unless you
  accept a 3+2 row split.
- **Title:** 2–5 words (fits on one line on desktop).
- **Body:** 1–2 concise sentences (~18–30 words).

### How `landing.closing` composes inline

Both packaged themes render `landing.closing` as a single inline paragraph:
`{heading} {body} <a href={link.href}>{link.label}</a>`.

Write `body` so it leads cleanly into `link.label` without repeating the link
title inside the sentence:

<!-- manual:skip reason="illustrative do/don't landing copy comparison" -->
```ts
// Avoid: repeats the link label after a period
closing: {
  heading: 'Ready to explore?',
  body: 'Start with Why Kestrel or jump into the reference.',
  link: { label: 'Why Kestrel', href: '/manual/why/' },
}

// Prefer: sentence flows directly into the link or closes cleanly before an action label
closing: {
  heading: 'Ready to explore?',
  body: 'Compare schedules and retention rules in the',
  link: { label: 'Quickstart guide', href: '/manual/quickstart/' },
}
```

### Install command length

Keep `landing.install.command` to a single short command (ideally `<= 42`
characters so it fits inside a `390px` phone viewport without horizontal
scrolling). Both themes scroll overflowing install boxes safely, so longer
commands will not break page width, but short commands copy and read faster.

## Table authoring standards

Both `ledger` and `harbor` contain wide tables horizontally inside the reading
column on every viewport, preserve literal case in `th code`, and prevent
`table code` tokens from shattering mid-word. Even with safe horizontal
scrolling, an eight-column matrix stuffed with full module paths is hard to scan
on a phone.

Recommended standards:

- **Column budget:** keep overview comparison tables to **4–5 scannable
  columns** (for example: *Adapter*, *Driver*, *Build*, *Transactions*). Move
  full package import paths, build flags, and per-version caveats onto each
  item's dedicated reference page.
- **Concise prose headers:** keep `<th>` labels short (1–3 words) and prefer
  prose over lists of method signatures (`Transactions` rather than
  `` `Tx` / `TxContext` ``). When a column header legitimately names a literal
  identifier in backticks, both themes preserve its exact casing.
- **Short cell tokens:** use short linked names or brief values in overview
  cells rather than multi-sentence paragraphs or stacked code blocks.

## Document authoring standards

### Headings and tables of contents

- **Do not manually number headings** (`## 1. Install`, `## 2. Configure`) when
  using `ledger`, because `ledger`'s page TOC numbers every entry automatically
  via CSS counters (`1`, `2`, `3`…) — manual numbers produce `2  1. Install`.
  Write descriptive unnumbered headings (`## Install`, `## Configure`) so both
  themes render clean TOCs.
- **Keep heading hierarchy strict:** one `<h1>` (rendered by the layout from
  frontmatter `title`), `##` for major sections, `###` for subsections. Never
  skip from `##` to `####`.

### Code blocks

- **Built-in click-to-copy:** both packaged themes attach a copy icon button to
  every `<pre>` block (including landing install snippets) via progressive
  enhancement. Clicking copies the code text and confirms with a checkmark only
  after a confirmed clipboard write.
- **Line-length discipline:** wrap tutorial and guide code samples to roughly
  **75–85 characters per line** where practical so the core logic reads without
  horizontal scrolling in `ledger`'s `56rem` wide track and `harbor`'s `820px`
  column (while prose above and below stays at comfortable reading measure).
- **Break long shell commands with `\` continuations:** Manifold cannot safely
  reflow shell commands automatically without a shell parser (quotes, heredocs,
  and pipelines would break), so keep long CLI invocations readable at authoring
  time by separating environment variables, the command, and flags across lines:

<!-- manual:skip reason="illustrative do/don't shell command line-wrapping comparison" -->
```bash
# Avoid: single long line forces horizontal scrolling
BEACON_LOG=debug BEACON_METRICS_ADDR=127.0.0.1:9090 go run . --config ./beacon.toml --drain-timeout 20s

# Prefer: group env vars, command, and flags with \ continuations
BEACON_LOG=debug \
BEACON_METRICS_ADDR=127.0.0.1:9090 \
  go run . \
    --config ./beacon.toml \
    --drain-timeout 20s
```

- **Always tag the language** on fenced code blocks (` ```ts `, ` ```go `,
  ` ```bash `) so Prism highlights keywords and comments cleanly.

### Navigation tree and page depth

- **Group related pages** under 3–6 top-level groups with 3–7 pages each
  (roughly 15–30 total pages stays comfortable in `harbor`'s sticky sidebar and
  `ledger`'s 3-column foot index).
- **Keep breadcrumbs shallow** (site → group → page, at most one nested
  subgroup) so mobile breadcrumbs stay on one or two lines.

## Theme customization ladder

When you need to customize a packaged theme, move down this ladder in order and
stop as soon as your goal is met:

1. **CSS custom properties (lowest maintenance):** import the packaged theme's
   `theme.css` and override only its declared design tokens in your site
   stylesheet (`ledger`: `--paper`, `--ink`, `--accent`, `--rule`, `--measure`,
   `--measure-wide`; `harbor`: `--ground`, `--accent`, `--link`, `--prose`,
   `--measure`). Keep every text colour at `>= 4.5:1` contrast against every
   ground it sits on.
2. **Wrap or replace one component:** keep the packaged `DocumentLayout.astro`
   and `theme.css`, and swap only `Landing.astro` (for a custom marketing
   homepage) or `Note.astro` while preserving `<article data-authored-content>`.
3. **Custom theme (`manifold init --theme custom`):** author all five
   components against `@maquinista-dev/manifold/themes` when you need a
   fundamentally different layout shell, following the
   [theme authoring style guide](theme-guide.md) to stay aligned with
   Manifold's design vision and verification bar.

Never copy a packaged theme's files into your repository just to tweak colours
or copy; overriding tokens or swapping one component keeps upgrades automatic.

## Pre-publish visual review checklist

`manifold verify` checks HTML structure, metadata, references, and conditional
math, diagram, and image assets (including off-origin asset checks for those
verified surfaces). For site-wide zero-remote-fetch verification across every
route and stylesheet, pair it with the built-output resource-load and
same-origin browser audit in the [theme authoring style
guide](theme-guide.md#theme-verification-and-release-checklist), and run one
quick desktop + mobile visual pass before publishing a new site or major
content reshuffle.

Inspect your built `dist/` at **desktop (`1440×900`)** and **mobile
(`390×844`)** widths:

- [ ] **Landing page:** hero headline, CTA hierarchy, install snippet, and
      feature grid (check for balanced rows and clean wrapping with your actual
      feature count), plus `<title>` / `og:title` with no duplicated site name.
- [ ] **Mobile first screen on a doc page:** page `<h1>` is immediately visible
      above the fold (in `harbor`, the navigation disclosure starts collapsed
      to its `Menu` toggle and opens/closes cleanly without JavaScript).
- [ ] **Widest table:** scrolls horizontally inside the reading column without
      colliding with `harbor`'s sticky `On this page` rail, preserves exact
      casing in `th code`, and never splits inline `<code>` mid-word; narrow
      2–3 column tables have cleanly aligned rules.
- [ ] **Longest code block:** scrolls inside `<pre>` without pushing document
      `scrollWidth` past `clientWidth`.
- [ ] **Navigation & index:** all groups are reachable (in `ledger`, the
      running-head `Index` link jumps to `#lg-index`; in `harbor`, desktop
      sidebar scrolls cleanly on tall trees).
- [ ] **Zero console / network errors** and zero document-level horizontal
      overflow (`document.documentElement.scrollWidth === document.documentElement.clientWidth`).
