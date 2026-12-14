# examples/tidepool — the second publication

Tidepool Field Notes is a small, posts-only publication: an index, an about
page, four notes (one a draft), a full-content feed and the machine surfaces.
It is a **fixture**: the conformance harness (`pnpm run check:consumers`, from
the repository root) builds it and runs manifold's contract checks over the
result. It is deliberately different from the first consumer, and it changes
when the contract changes, not for taste.

## The site prefix

`TIDEPOOL_BASE` chooses where under the origin the site is served (default
`/`, the domain root). `src/consts.ts` reads it once, normalised with
manifold's `normalizeBase`, into `SITE.base`, and `astro.config.mjs` sets
Astro's `base` from the same object.

```bash
pnpm run build                       # at the domain root
TIDEPOOL_BASE=/kestrel pnpm run build # under /kestrel
```

`dist/` has the same files either way; only URLs change. Astro 7.4.1
serves a prefix correctly only when it holds no percent-escape, so a prefix
such as `/a%25b`, `/caf%C3%A9` or `/a%24b` is refused at build time, naming the
reason. Every template writes
an href through `sitePath` (`src/consts.ts`), which joins the prefix, so the
masthead, the note list, the source link, the RSS alternate link and the
`robots.txt` preamble all carry it. The canonical link is `Astro.url`, which
Astro already prefixes. Tidepool has no document catalog, so it carries no
page-relative content link for manifold to verify; that proof is
`examples/project-site`'s.
