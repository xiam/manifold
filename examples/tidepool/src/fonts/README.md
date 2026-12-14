# Tidepool's fonts — provenance

The three families the signal theme sets, self-hosted so that nothing is
fetched from another origin to read the site. `src/styles/global.css` declares
each file with `@font-face` and a relative `url('../fonts/…')`, so Vite
copies it into the build as a hashed asset under the site prefix. All three
families are licensed under the SIL Open Font License 1.1; the licence text for
each sits beside the files.

Every file is static (one weight, one style), never variable, and covers the
Latin-1 range IBM publishes as its `Latin1` split:
`U+0000, U+000D, U+0020-007E, U+00A0-00FF, U+0131, U+0152-0153, U+02C6, U+02DA,
U+02DC, U+2013-2014, U+2018-201A, U+201C-201E, U+2020-2022, U+2026, U+2030,
U+2039-203A, U+2044, U+20AC, U+2122, U+2212, U+FB01-FB02`.

## IBM Plex Sans and IBM Plex Mono — unmodified upstream subsets

IBM Plex carries the Reserved Font Name "Plex" (OFL condition 3), so these
files are **IBM's own published latin subsets, byte for byte**, never a subset
made here. Licence: [`OFL-IBM-Plex.txt`](OFL-IBM-Plex.txt) (the release's
`LICENSE.txt`, identical in both archives, line endings normalised to LF).

| File | Bytes | SHA-256 | Upstream |
|---|---:|---|---|
| `IBMPlexSans-Regular-Latin1.woff2` | 20984 | `b5ad7bd39f996144915f0ad9849a90183b27d8c28ad97ed98af5b1bebc51f6b1` | `@ibm/plex-sans@1.1.0`, `fonts/split/woff2/` |
| `IBMPlexSans-Italic-Latin1.woff2` | 22924 | `0a06b98143f3453b81f3c396241a01c6c4cff84c1a77bf0c75b18bd603018506` | `@ibm/plex-sans@1.1.0`, `fonts/split/woff2/` |
| `IBMPlexSans-SemiBold-Latin1.woff2` | 22260 | `fff0ab3a88b0b4aa0b693e4f0201359a15183b08e3fa5696d1918d8f0ade8ad5` | `@ibm/plex-sans@1.1.0`, `fonts/split/woff2/` |
| `IBMPlexMono-Regular-Latin1.woff2` | 17544 | `e8993d946649b9d01abb1ed06d574b19d8ea3e66b5c3948602db335c44c18e56` | `@ibm/plex-mono@2.5.0`, `fonts/split/woff2/` |
| `IBMPlexMono-Medium-Latin1.woff2` | 17868 | `41201b658a328b9d00368215c2f1102770f80b15952ab82631e4006255e6365d` | `@ibm/plex-mono@2.5.0`, `fonts/split/woff2/` |

Release archives (IBM's `plex` repository, per-family releases):

- <https://github.com/IBM/plex/releases/download/%40ibm%2Fplex-sans%401.1.0/ibm-plex-sans.zip>
- <https://github.com/IBM/plex/releases/download/%40ibm%2Fplex-mono%402.5.0/ibm-plex-mono.zip>

## Space Grotesk — subset here

Space Grotesk reserves no font name, so its static weights are subset locally
to the same Latin-1 range. Licence: [`OFL-Space-Grotesk.txt`](OFL-Space-Grotesk.txt)
(the release's `OFL.txt`, line endings normalised to LF).

| File | Bytes | SHA-256 | Input (SHA-256) |
|---|---:|---|---|
| `SpaceGrotesk-Medium-Latin1.woff2` | 22184 | `790b5d5cfb85a30d64a1be44b389cfa9a875959630016a735f4a8e9c6756a704` | `woff2/static/SpaceGrotesk-Medium.woff2` (`f20a85be4c8a74ddad94d46fcce503666498855e5a87755d75cd728d801bbe58`) |
| `SpaceGrotesk-Bold-Latin1.woff2` | 21612 | `652931b808753dd9210d23b00a3b475fc84cc222ebfb72d8742a9fabe73773f0` | `woff2/static/SpaceGrotesk-Bold.woff2` (`06d705cebbab916f0c0fe82b6c6f4cae06aa07fd6f5ee078421206040326ef63`) |

Input: Space Grotesk 2.0.0,
<https://github.com/floriankarsten/space-grotesk/releases/download/2.0.0/SpaceGrotesk-2.0.0.zip>.
Command (fontTools 4.46.0), run once per weight `W` in `Medium`, `Bold`:

```sh
python3 -m fontTools.subset SpaceGrotesk-W.woff2 \
  --unicodes='U+0000,U+000D,U+0020-007E,U+00A0-00FF,U+0131,U+0152-0153,U+02C6,U+02DA,U+02DC,U+2013-2014,U+2018-201A,U+201C-201E,U+2020-2022,U+2026,U+2030,U+2039-203A,U+2044,U+20AC,U+2122,U+2212,U+FB01-FB02' \
  --layout-features='*' --flavor=woff2 \
  --output-file=SpaceGrotesk-W-Latin1.woff2
```

Total: seven files, 145376 bytes.
