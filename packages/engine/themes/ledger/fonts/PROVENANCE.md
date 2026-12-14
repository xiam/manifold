# Ledger's fonts

Ledger self-hosts its two typefaces, so a page fetches nothing from another
origin. Every font here is **unmodified**: each `.woff2` is byte for byte the
file its upstream release publishes, and each licence is the upstream's own
text. Nothing was subset, renamed or rebuilt here. Both families reserve their
names under the SIL Open Font License (Source Serif 4: "Source"; IBM Plex Mono:
"Plex"), and an unmodified file may keep them.

`theme.css` declares each file with `@font-face` and a relative
`url('./fonts/…')`, so Vite copies it into `_astro/` with the rest of the build.

| File | Family, style, weight | Kind | Bytes | SHA-256 |
|---|---|---|---|---|
| `SourceSerif4-Regular.ttf.woff2` | Source Serif 4, normal, 400 | static, complete character set | 76260 | `6b053e98f0838afe81f3e784727be4583a7c13bb42f198dc5202ecffee0aaee0` |
| `SourceSerif4-Semibold.ttf.woff2` | Source Serif 4, normal, 600 | static, complete character set | 80732 | `457a13ac92e977d82e376038a2daac7fdb5433610910bf5787bdf6c1c3781865` |
| `SourceSerif4-It.ttf.woff2` | Source Serif 4, italic, 400 | static, complete character set | 59716 | `ca3b17ed1e3e668ffd9e03385cfd46e1b095df783de53710d25d41241496026b` |
| `IBMPlexMono-Regular-Latin1.woff2` | IBM Plex Mono, normal, 400 | static, upstream's Latin1 subset | 17544 | `e8993d946649b9d01abb1ed06d574b19d8ea3e66b5c3948602db335c44c18e56` |
| `IBMPlexMono-Medium-Latin1.woff2` | IBM Plex Mono, normal, 500 | static, upstream's Latin1 subset | 17868 | `41201b658a328b9d00368215c2f1102770f80b15952ab82631e4006255e6365d` |

## Source Serif 4, version 4.005

- Upstream: Adobe, https://github.com/adobe-fonts/source-serif, release `4.005R`.
- Archive: https://github.com/adobe-fonts/source-serif/releases/download/4.005R/source-serif-4.005_WOFF2.zip
  (SHA-256 `af10e80dcd2296748b04cb9917db9f7ba0ae65101165fd2f0c16b9812d9abd28`).
- Files: `source-serif-4.005_WOFF2/TTF/SourceSerif4-{Regular,Semibold,It}.ttf.woff2`,
  the default (text) optical size.
- Why the complete files: Google Fonts serves this family only as one
  variable-axis file per style, and Adobe publishes no latin-only static file.
  A latin subset made here would be a modified font under the reserved name,
  so the upstream files are used whole.
- Licence: `OFL-SourceSerif4.md`, the archive tag's `LICENSE.md`
  (https://raw.githubusercontent.com/adobe-fonts/source-serif/4.005R/LICENSE.md).

## IBM Plex Mono, version 2.005

- Upstream: IBM, https://github.com/IBM/plex, release `@ibm/plex-mono@2.5.0`.
- Archive: https://github.com/IBM/plex/releases/download/%40ibm/plex-mono%402.5.0/ibm-plex-mono.zip
  (SHA-256 `6d23f01257663d8cc49a0d64c22ced630b79e0e2a0ac08a0da86e9a38bbc481c`).
- Files: `ibm-plex-mono/fonts/split/woff2/IBMPlexMono-{Regular,Medium}-Latin1.woff2`,
  IBM's own Latin1 split. `theme.css` gives them the `unicode-range` IBM's
  `IBMPlexMono-Regular.css` in the same directory declares for that subset.
- Licence: `OFL-IBMPlexMono.txt`, the archive's `ibm-plex-mono/LICENSE.txt`.
  The archive ships it with CRLF line endings; it is committed with LF, the
  text otherwise as published.
