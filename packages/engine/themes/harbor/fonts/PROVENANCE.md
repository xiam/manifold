# Harbor's fonts

Harbor self-hosts its two typefaces, so a page fetches nothing from another
origin. Both are licensed under the SIL Open Font License 1.1, and **neither
declares a Reserved Font Name** (the copyright line of each licence names no
reserved name), so a subset made here may keep the family name. Each licence
is the upstream's own text, committed unchanged.

`theme.css` declares each file with `@font-face` and a relative
`url('./fonts/…')`, so Vite copies it into `_astro/` with the rest of the build.

Every file is **static** (one weight, one style), never variable, and is a
Latin-1 subset made here from the upstream release's static web font, with all
OpenType layout features kept. The range is the Latin-1 split IBM publishes for
Plex (the one Tidepool's fonts use), plus the four arrows `U+2190-2193`:
`U+0000, U+000D, U+0020-007E, U+00A0-00FF, U+0131, U+0152-0153, U+02C6, U+02DA,
U+02DC, U+2013-2014, U+2018-201A, U+201C-201E, U+2020-2022, U+2026, U+2030,
U+2039-203A, U+2044, U+20AC, U+2122, U+2190-2193, U+2212, U+FB01-FB02`.

| File | Family, weight | Bytes | SHA-256 | Input (SHA-256) |
|---|---|---:|---|---|
| `Inter-Regular-Latin1.woff2` | Inter, 400 | 26340 | `4ed454fc883e2ead59e0442f90f4d60348f711dbab6510319771f3fdd3fd9daa` | `web/Inter-Regular.woff2` (`e06f6b1bc553aaea4e4668023ed0ab0a147129c3107f511bc7d03d361b0ae085`) |
| `Inter-Medium-Latin1.woff2` | Inter, 500 | 27220 | `c3aaf8afcc833c111e6ba879653c62e3351f89882d00040172876e404ba04fe1` | `web/Inter-Medium.woff2` (`0ff3e94614e1493eb556314fd247ae6c4a85a7783b4cc86be539940cf83f2a48`) |
| `Inter-SemiBold-Latin1.woff2` | Inter, 600 | 26996 | `6f10fc807c23b142fda485fe3db8ab3f2f9afc8f0bcfbde5ee74ed0bd445e3bc` | `web/Inter-SemiBold.woff2` (`5cb7103e4e605989afebc03d989c79201e54b21b5183db33981f70db9178a301`) |
| `Inter-Bold-Latin1.woff2` | Inter, 700 | 27056 | `2afc8d34e942df50a01d2bf0bf5e653b209f1660e17975fba60b63d90608a560` | `web/Inter-Bold.woff2` (`fa888127b6da015b65569f0351f3b5c391ad928904951f1c20e9f8462a8d95ea`) |
| `JetBrainsMono-Regular-Latin1.woff2` | JetBrains Mono, 400 | 34168 | `c590a5af1329ebadc311f83916955e3c906379008ed1c5d2ec2d75a008f89d82` | `fonts/webfonts/JetBrainsMono-Regular.woff2` (`a9cb1cd82332b23a47e3a1239d25d13c86d16c4220695e34b243effa999f45f2`) |
| `JetBrainsMono-Medium-Latin1.woff2` | JetBrains Mono, 500 | 34892 | `280ba131e5ea07539905e89d8043d5810b28f9d33bcc15dfc454bda2eb03c015` | `fonts/webfonts/JetBrainsMono-Medium.woff2` (`086c48dfbea9ddaff1320f7e09399b8e2924e88ce67453721255db3bdbb5a353`) |

Total: six files, 176672 bytes.

## Inter, version 4.1

- Upstream: The Inter Project Authors, https://github.com/rsms/inter, release `v4.1`
  (font version `4.001`).
- Archive: https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip
  (SHA-256 `9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e`).
- Inputs: `web/Inter-{Regular,Medium,SemiBold,Bold}.woff2`, the static web fonts.
- Licence: `OFL-Inter.txt`, the archive's `LICENSE.txt`.

## JetBrains Mono, version 2.304

- Upstream: The JetBrains Mono Project Authors, https://github.com/JetBrains/JetBrainsMono,
  release `v2.304`.
- Archive: https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip
  (SHA-256 `6f6376c6ed2960ea8a963cd7387ec9d76e3f629125bc33d1fdcd7eb7012f7bbf`).
- Inputs: `fonts/webfonts/JetBrainsMono-{Regular,Medium}.woff2`, the static web fonts.
- Licence: `OFL-JetBrainsMono.txt`, the archive's `OFL.txt`.

## Command

fontTools 4.46.0, run once per input file `IN` with output `OUT` named as in the
table above:

```sh
python3 -m fontTools.subset IN \
  --unicodes='U+0000,U+000D,U+0020-007E,U+00A0-00FF,U+0131,U+0152-0153,U+02C6,U+02DA,U+02DC,U+2013-2014,U+2018-201A,U+201C-201E,U+2020-2022,U+2026,U+2030,U+2039-203A,U+2044,U+20AC,U+2122,U+2190-2193,U+2212,U+FB01-FB02' \
  --layout-features='*' --flavor=woff2 \
  --output-file=OUT
```
