// The one theme every figure imports: the font, the
// palette, the stroke weights and the exact-pinned packages. Every figure
// starts with `#import "theme.typ": *` and `#show: figure-page`, so all four
// kinds — fletcher diagrams, diagraph graphs, cetz-plot charts and cetz
// drawings — share one look. Its SHA-256 is recorded in
// diagrams/provenance.json: a change here makes every figure stale until
// `pnpm run figures:build` runs again.

// Exact pins. Each is vendored under packages/preview/ and locked in
// lock.json. The compile reads packages only from there and runs with every
// fetch refused, so a version that is not vendored fails the compile instead
// of being downloaded.
#import "@preview/fletcher:0.5.8"
#import "@preview/diagraph:0.3.8"
#import "@preview/cetz:0.5.2"
#import "@preview/cetz-plot:0.1.4"

// The vendored font (fonts/, locked) for text, and Typst's embedded New
// Computer Modern Math for formulas, the face closest to the site's KaTeX.
// `fallback: false` draws a glyph the font lacks as a visible box, with a
// compiler warning, rather than silently switching to another face.
#let font = "DejaVu Sans"
#let math-font = "New Computer Modern Math"

#let palette = (
  ink: rgb("#1f2933"),
  muted: rgb("#52606d"),
  accent: rgb("#1d4ed8"),
  accent-soft: rgb("#dbe4fb"),
  warn: rgb("#b45309"),
  warn-soft: rgb("#fbe8d3"),
  ok: rgb("#047857"),
  ok-soft: rgb("#d5f0e6"),
  paper: white,
)

#let stroke-weight = 0.9pt
#let thin-weight = 0.6pt
#let ink-stroke = stroke-weight + palette.ink
#let thin-stroke = thin-weight + palette.muted

// The same theme for Graphviz (diagraph): node and edge colours and line
// weights as DOT default attributes, derived from the values above, so a
// state machine follows the theme like every other figure. Graphviz's
// penwidth is in points, as Typst's stroke weights are.
#let dot-defaults = {
  let q(c) = "\"" + c.to-hex() + "\""
  let w = str(calc.round(stroke-weight / 1pt, digits: 3))
  ("node [color=" + q(palette.ink) + ", fontcolor=" + q(palette.ink) + ", penwidth=" + w + "] "
    + "edge [color=" + q(palette.ink) + ", fontcolor=" + q(palette.muted) + ", penwidth=" + w + "] ")
}

// Page and text set-up shared by every figure: the page is exactly the
// figure plus a small margin, on an opaque white ground.
#let figure-page(body) = {
  set page(width: auto, height: auto, margin: 6pt, fill: palette.paper)
  set text(font: font, size: 10pt, fill: palette.ink, fallback: false)
  show math.equation: set text(font: math-font)
  body
}
