# Raw Typst outputs, one per figure kind

Unmodified `typst compile` output (Typst 0.14.2, the closure locked in
`examples/project-site/figures/lock.json`, `--ignore-system-fonts`, the vendored
font and package paths, every fetch refused) for the four figure kinds
supported by the offline figure toolchain. They are the "before" side of the flattener's focused tests
(`scripts/test/flatten-svg.test.mjs`) and of its visual-equivalence contract
(`scripts/test/visual-equivalence.test.mjs`), so those tests need no Typst.

| File | Kind | What it shows |
|---|---|---|
| `fletcher.svg` | fletcher node-edge diagram | Kestrel's parts: configuration, scheduler, job runner, source, destination, lock file |
| `diagraph.svg` | diagraph (Graphviz) state machine | the states of one job run; the Graphviz drawing is an embedded `data:` SVG image |
| `cetz-plot.svg` | cetz-plot chart | snapshots kept by `keep = 7` over two weeks |
| `cetz.svg` | cetz Euler diagram with formulas | all snapshots ⊇ kept ⊇ newest |

Do not edit them by hand; they are compiler output. Their sources join the site with
its figures, and from then on the real-compiler acceptance holds fresh compiles to
the same contract.
