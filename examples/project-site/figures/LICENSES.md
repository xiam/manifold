# Licenses of the vendored figure inputs

Everything under `figures/packages/` and `figures/fonts/` is third-party, committed
**verbatim** from the upstream archive named in `lock.json` (its SHA-256 is recorded
there, beside the SHA-256 of the vendored tree). Nothing here is modified; each
package keeps its own `LICENSE` file. The Typst binary is not committed: `pnpm run
figures:bootstrap` downloads it, and it carries its own `LICENSE` and `NOTICE` in the
release archive.

These files are the inputs of this example site's figures only. They are not part of
`@maquinista-dev/manifold` and are never packed into it.

## Typst packages (`packages/preview/<name>/<version>/`)

| Package | Version | License | Upstream |
|---|---|---|---|
| `cetz` | 0.3.4 | LGPL-3.0-or-later | https://github.com/cetz-package/cetz |
| `cetz` | 0.5.2 | LGPL-3.0-or-later | https://github.com/cetz-package/cetz |
| `cetz-plot` | 0.1.4 | LGPL-3.0-or-later | https://github.com/cetz-package/cetz-plot |
| `diagraph` | 0.3.8 | MIT (the Typst package); see below for the bundled Graphviz | https://github.com/Robotechnic/diagraph |
| `fletcher` | 0.5.8 | MIT | https://github.com/Jollywatt/typst-fletcher |
| `oxifmt` | 0.2.1 | MIT-0 | https://github.com/PgBiel/typst-oxifmt |
| `oxifmt` | 1.0.0 | MIT OR Apache-2.0 | https://github.com/PgBiel/typst-oxifmt |

Why each is here: `theme.typ` imports `fletcher`, `diagraph`, `cetz` 0.5.2 and
`cetz-plot` directly. The rest is their closure: `fletcher` 0.5.8 imports `cetz` 0.3.4,
which imports `oxifmt` 0.2.1; `cetz-plot` 0.1.4 imports `cetz` 0.5.2, which imports
`oxifmt` 1.0.0. `lock.json` names every one, and `pnpm run figures:verify` refuses a
vendored package it does not name.

**LGPL-3.0-or-later (`cetz`, `cetz-plot`).** The LGPL is a set of additional
permissions on top of the GNU GPL version 3, so both texts travel with the source:
each package's own `LICENSE` is the LGPL, and `licenses/GPL-3.0.txt` is the GPL it
refers to. The source is conveyed unmodified and complete, as published on Typst
Universe. `cetz` 0.5.2 includes `cetz-core/cetz_core.wasm`, the package's own compiled
core, under the same license; its source is in the upstream repository at the tag
`v0.5.2`.

**Graphviz and Expat in `diagraph`.** `diagraph/0.3.8/graphviz_interface/diagraph.wasm`
is a WebAssembly build of Graphviz 16.1.0 and libexpat 2.7.5, compiled by the
`diagraph` project with its `graphviz_interface/Makefile`, which downloads exactly
those two releases. The package's own `LICENSE` covers only its own code, so the
notices of the two libraries compiled into the binary travel here:

- **Graphviz 16.1.0** is distributed under the Eclipse Public License 1.0
  (`licenses/EPL-1.0.txt`). The source corresponding to this object code is
  available from the Graphviz project, release 16.1.0
  (https://gitlab.com/graphviz/graphviz, the archive the Makefile downloads from
  the project's package registry), and the interface source from the `diagraph`
  repository at the tag `0.3.8`. The EPL's warranty disclaimer and limitation of
  liability apply to it as stated in that license; no other party offers a
  warranty for it here.
- **libexpat 2.7.5** is distributed under the MIT license with its own copyright
  notice. `licenses/Expat-2.7.5-COPYING.txt` is that release's `COPYING` file,
  unmodified (https://github.com/libexpat/libexpat, tag `R_2_7_5`): the copyright
  of Thai Open Source Software Center Ltd and Clark Cooper, of the Expat
  maintainers, and the permission notice.

## Fonts (`fonts/`)

| File | Family | License | Upstream |
|---|---|---|---|
| `DejaVuSans.ttf` | DejaVu Sans | DejaVu fonts license (Bitstream Vera license plus the Arev fonts terms; public-domain changes) | DejaVu fonts 2.37, https://github.com/dejavu-fonts/dejavu-fonts |
| `DejaVuSans-Bold.ttf` | DejaVu Sans Bold | as above | as above |

`fonts/LICENSE` is the license file from the same DejaVu release, unmodified. The
compile passes `--ignore-system-fonts --font-path figures/fonts`, so these two files
and the fonts embedded in the Typst binary (for formulas, New Computer Modern Math)
are the only faces a figure can use.

## License texts (`licenses/`)

| File | Text |
|---|---|
| `GPL-3.0.txt` | GNU General Public License, version 3 (from gnu.org) |
| `EPL-1.0.txt` | Eclipse Public License 1.0 (SPDX license-list text) |
| `Expat-2.7.5-COPYING.txt` | libexpat 2.7.5's copyright and permission notice (its `COPYING` file) |

Each of these is listed under `notices` in `lock.json` with the input it covers and
its SHA-256, so `pnpm run figures:verify` refuses a missing or changed notice.
