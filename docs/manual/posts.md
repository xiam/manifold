# Posts: building a dated publication on manifold

This chapter of the [consumer manual](README.md) covers the **post** API: a
dated stream, served at `/posts/<id>/`, ordered newest first, with an RSS feed.
A blog, a logbook or a newsletter archive is built this way. A project site
with undated guides, manuals and examples uses the document API instead; start
at [getting started](getting-started.md). A site can have both
([posts and documents together](content.md#posts-and-documents-together)).

Everything here has been published since `0.2.0`. Two things differ from the rest of
the manual. **This chapter's code blocks are not executed by
`pnpm run check:guide`.** The post API is exercised in this repository by the
Tidepool harness instead (`pnpm run check:consumers`, [§ 7b](#7b-inside-the-manifold-repository--the-in-repo-harness)).
And this chapter was previously the single consumer guide, `docs/INTEGRATION.md`.
That path now maps every old section to its new home.

Release archive staging and verification, `engineStrict: true`, `pnpm install` versus `pnpm install --frozen-lockfile`, the
CI sequence and upgrading are the same for both APIs. They are explained once,
in [getting started](getting-started.md#1-place-and-verify-the-release-archive) and [upgrading](upgrading.md), and this
chapter links there instead of repeating them.

This chapter is written against a real consumer. `examples/tidepool` is
**Tidepool Field Notes**, a naturalist's logbook with a dark "signal" theme in
self-hosted display and sans type, CC BY-SA 4.0 content licensing, and a
component of its own. It
drives the same `@maquinista-dev/manifold` API. Every step below points at the
file in that example where it is done, so the chapter and a working consumer
never drift.

That Tidepool exists at all is the proof the boundary holds:
two visibly and editorially independent publications build from the same API
without copying a line of implementation.

## What you supply, what manifold owns

Manifold is three product divisions with verification across them; a consumer
is the **composition root** that wires them, plus the inputs they read. In one
table:

| You supply | Manifold owns | Import path |
|---|---|---|
| `SITE` identity, licence, nav | the rules over those values | — (a plain typed object) |
| content + a collection schema | the schema invariants, draft/order/source-format, entry→post normalisation | `@maquinista-dev/manifold/content` |
| HTML layouts and components | the canonical/OG/JSON-LD builders | `@maquinista-dev/manifold/metadata` |
| a `renderBody` closure, a component registry, a feed sanitiser extension | MDX flattening, the sanitiser **policy**, the registry shape | `@maquinista-dev/manifold/render` |
| thin route adapters | the feed / `llms` / `robots` / raw-source generators | `@maquinista-dev/manifold/surfaces` |
| when and how to run them | the invariants manifold guarantees, as assertions | `@maquinista-dev/manifold/verify` |

The one direction that never reverses: **manifold imports no file from any
consumer** — not by package name, not by path. It receives your identity,
content, and registry as typed parameters. `pnpm run check:consumers` asserts
this (step 7).

## 1. Create the project

> **Which of the two readings applies to you.** Almost certainly the first.
>
> - **You are building your own publication, in your own repository.** Install
>   `@maquinista-dev/manifold` from a verified GitHub Release archive placed
>   beside your repository (`../releases/maquinista-dev-manifold-0.5.0.tgz`).
>   That is §1a, and it is the rest of this guide's assumption.
> - **You are editing `examples/tidepool` inside the manifold repository.** That
>   fixture is a pnpm workspace and builds manifold from source rather than
>   installing it. That is §1b, and it applies to nobody outside this repository.

### 1a. An external consumer — install the package

Download and verify the release archive (`maquinista-dev-manifold-0.5.0.tgz`,
`SHA256SUMS`, and `SHA512SUMS`) from
`https://github.com/xiam/manifold/releases/tag/v0.5.0` (once published; before
publication, pack a test archive from source with `make pack`) into a sibling
`../releases/` directory and verify `sha256sum --check SHA256SUMS` and
`sha512sum --check SHA512SUMS`, using the standalone `pnpm@12.28.0`
configuration shown in [getting started](getting-started.md). Installing
`@maquinista-dev/manifold` by package name from npmjs is unsupported.

Then point `package.json` at that verified archive using a relative `file:`
locator and pin every peer **exactly** — no caret, no tilde. This is your
`package.json`; `scripts/check-conformance.mjs` is the file [step 7](#7a-as-an-external-consumer--the-one-you-want)
hands you:

```json
{
  "name": "your-publication",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22.22.0" },
  "packageManager": "pnpm@12.28.0",
  "publishedSurfaces": ["rss.xml", "llms.txt", "llms-full.txt", "robots.txt", "sitemap-index.xml"],
  "scripts": {
    "dev": "astro dev",
    "build": "astro build",
    "check": "astro check",
    "check:conformance": "node scripts/check-conformance.mjs"
  },
  "dependencies": {
    "@astrojs/markdown-remark": "7.3.1",
    "@maquinista-dev/manifold": "file:../releases/maquinista-dev-manifold-0.5.0.tgz",
    "@astrojs/mdx": "8.0.1",
    "@astrojs/sitemap": "3.7.3",
    "astro": "7.4.1",
    "@mdx-js/mdx": "3.1.1",
    "remark-math": "6.0.0"
  },
  "devDependencies": {
    "@astrojs/check": "0.9.10",
    "typescript": "5.9.3",
    "yaml": "2.9.0",
    "htmlparser2": "12.0.0"
  }
}
```

**`@astrojs/check` and `typescript` are not optional if you keep the `check`
script.** `astro check` shells out to them, Astro declares neither itself, and it
refuses to install them for you in CI. In the manifold repository
`examples/tidepool` gets away with an empty `devDependencies` only because the
workspace root supplies them — you have no root to inherit from, so declare them.

**`astro`, `@mdx-js/mdx`, and `remark-math` are manifold's exact-pinned peers**,
so they are yours to supply and yours to match. They are peers because they are
shared *instances*, not libraries manifold may keep a private copy of: the
content schema is built with **your** Astro's `zod`, and `@mdx-js/mdx` with
`remark-math` is what manifold parses an MDX body with. On the explicit unified
route (`markdown: { processor: unified({ remarkPlugins: [remarkMath] }) }`) it
is also what **your** build compiles it with; on Astro 7's default route it is
not, and agreement there is verified for ordinary MDX but not guaranteed
([mathematics](content.md#mathematics)). Two copies fail silently — a
schema built by one instance and validated by another — rather than failing to
resolve. The packed-consumer proof checks the actual module paths from both consumers.

For the same reason **a peer bump is an incompatible change** whatever the API
did: it rejects a consumer still on the former pin at install time. See
[SPECS.md](../SPECS.md#versioning-and-compatibility).

**A `tsconfig.json`, and it is not optional either.** manifold reaches you
entirely through subpath exports, and `astro check` resolves those through
TypeScript, which reads its resolution mode from `tsconfig.json`:

```json
{
  "extends": "astro/tsconfigs/strict",
  "include": [".astro/types.d.ts", "**/*"],
  "exclude": ["dist"]
}
```

Omit it and the failure is a confusing one, because the two commands disagree.
`pnpm run build` succeeds — Vite resolves `exports` natively — while `pnpm run
check` reports `ts(2307): Cannot find module '@maquinista-dev/manifold/content'`
against **every** manifold import, adding the true cause as an aside: *"There
are types at …/dist/content.d.ts, but this result could not be resolved under
your current 'moduleResolution' setting."* With no `tsconfig.json` TypeScript
falls back to its pre-`exports` resolution, which cannot read an exports map at
all, so it is not your imports that are wrong. On this guide's own project the
difference is 7 errors versus 0.

The `include` line earns its place separately: it is what puts your `src/` and
Astro's generated `.astro/types.d.ts` in the program. Without the file
`astro check` silently checked **10** of the same project's 22 files, so the
omission narrows the check as well as breaking it.

Then bootstrap the project **once**, which is what creates the lockfile:

```bash
pnpm install --no-frozen-lockfile
git add package.json pnpm-lock.yaml && git commit
```

In CI and fresh checkouts, first download and checksum-verify the exact release
archive into the sibling `../releases/` directory as shown in
[a CI sequence, in any provider](publishing.md#a-ci-sequence-in-any-provider),
then run `pnpm install --frozen-lockfile`.

There is no build step for manifold on your side. It ships compiled `dist/`
behind the subpath exports, so installing is the whole of it.

### 1b. Inside the manifold repository — the `examples/tidepool` fixture

`examples/tidepool` is not an external consumer and does not install the
package. It is a pnpm workspace that builds manifold **from source**, so that a
change to `packages/engine` is exercised by a real publication in the same
commit that makes it. Its manifest keeps the workspace wiring:

```jsonc
// examples/tidepool/package.json
{
  "name": "@example/tidepool",
  "private": true,
  "type": "module",
  "publishedSurfaces": ["rss.xml", "llms.txt", "llms-full.txt", "robots.txt", "sitemap-index.xml"],
  "scripts": {
    "predev": "pnpm --dir ../.. run build:manifold",
    "dev": "astro dev",
    "prebuild": "pnpm --dir ../.. run build:manifold",
    "build": "astro build",
    "precheck": "pnpm --dir ../.. run build:manifold",
    "check": "astro check"
  },
  "dependencies": {
    "@maquinista-dev/manifold": "workspace:0.5.0",
    "@astrojs/mdx": "8.0.1",
    "@astrojs/sitemap": "3.7.3",
    "astro": "7.4.1",
    "@mdx-js/mdx": "3.1.1",
    "remark-math": "6.0.0",
    "@astrojs/markdown-remark": "7.3.1"
  }
}
```

Each consumer command builds manifold through its own pre-hook. pnpm enables
these hooks in the repository configuration. Tidepool's exact
`workspace:` version must match `packages/engine/package.json`. pnpm refuses
a local version mismatch.

---

`declares "…" in publishedSurfaces` is not decoration in either case: the
conformance check (step 7) reads it and fails if your build stopped emitting a
surface you claim, so list exactly the machine surfaces you build.

**`astro.config.mjs` — what to keep, what is yours.** Some of the first
consumer's config is infrastructure manifold's guarantees rely on; the rest is
taste. Keep:

- `site: SITE.site` — read the origin from your own `consts.ts` so the build
  `site` and `SITE.site` can never name two different origins.
- `output: 'static'`.
- `build.inlineStylesheets: 'always'` **and** `vite.build.cssCodeSplit: false` —
  the CSS-pin pair that makes packaging a function of the CSS alone, so importing
  manifold cannot flip a scoped rule between an inline `<style>` and an external
  `<link>` ([SPECS.md](../SPECS.md#observable-outputs-that-must-not-change)).
- the Vite hash-update-marker strip plugin — inlining copies each stylesheet
  before Vite deletes its `/*$vite$…*/` bookkeeping marker, so it lands in every
  page and must be stripped ([examples/tidepool/astro.config.mjs](../../examples/tidepool/astro.config.mjs)).
- `compressHTML: true` — Astro 7's default deletes a space between text and a
  tag, which the licence-propagation checks read.
- `integrations: [mdx(), sitemap(), …]` — `mdx()` for `.mdx` posts and the feed's
  MDX server renderer; `sitemap()` for `sitemap-index.xml`.

Everything else is yours: your syntax highlighter and its colours (Tidepool
uses Prism, so its stylesheet colours the code), whether you have mathematics
at all (Tidepool has none, so it drops the first consumer's explicit
`unified()` pipeline entirely), the crawler welcome, your CSS. If you do have mathematics,
keep the explicit `unified({ remarkPlugins: [remarkMath] })` processor and pin
`@astrojs/markdown-remark`: on the default route mathematics either fails the
build or ships as literal `$…$` text ([mathematics](content.md#mathematics)).

## 2. Supply identity — `src/consts.ts`

Manifold exports no `SiteConfig` type; each subpath declares the subset it
reads. So you write your own config type and one object satisfies all of them
structurally — which is the boundary working: manifold is typed against a
shape, not against your file. See
[examples/tidepool/src/consts.ts](../../examples/tidepool/src/consts.ts).

- Required: `site`, `title`, `description`, `lang`, `author` (a name, never the
  bare domain — manifold refuses a domain), `contentLicense { name, url,
  summary[] }`, `codeLicense`, `navLinks[]`.
- `contentLicense.summary` is the licence's terms **in your own words**, one line
  each. Manifold emits them on both `llms*.txt`; your own templates place them
  where you choose (Tidepool's footer renders them on every page). The feed and
  page metadata carry the licence **name and deed**, not these lines. Manifold
  never authors the summary, because a second publication's terms are not the
  first's. Tidepool grants CC BY-SA 4.0, so its summary says "share your version
  under the same terms" — a sentence the first consumer's CC BY 4.0 would not.
- Optional `contact` and `sameAs`: set them and manifold derives
  `Person.email` / `Person.sameAs` in the profile JSON-LD; omit them and the
  properties are omitted, never defaulted. Tidepool sets both where the first
  consumer sets neither.

Export `SITE_ORIGIN` too and import it into `astro.config.mjs`, so the origin has
one source.

**Serving under a path prefix.** `site` stays the bare origin. A site served at
`https://tidepool.example/notes/` adds the optional `base: '/notes'`, from one
exported constant that `astro.config.mjs` also gives Astro as its `base`.
Tidepool reads it once from `TIDEPOOL_BASE` through `normalizeBase` (see
[examples/tidepool/src/consts.ts](../../examples/tidepool/src/consts.ts)); unset,
it is `/` and every byte is what it was before prefixes existed. Post paths stay
prefix-free (`/posts/<id>/`). manifold's surfaces add the prefix to every URL
they emit, and Tidepool's templates add it through one helper, `sitePath`. The
rules, including the unescaped-ASCII spelling, are in
[content § the site prefix](content.md#the-site-prefix), and hosting is in
[publishing](publishing.md#hosting-under-a-prefix).

**The feed resolves a post's links as a browser on the post's page would.** A
document-relative link (`../other/`, `#notes`) resolves against the post's
prefixed URL, so it stays under the prefix. A site-root link (`/posts/other/`)
is taken exactly as written: on a site under `/notes` it must be written
`/notes/posts/other/`. The feed never repairs it, because that would publish a
link the page does not have. Prefer document-relative links in post bodies
([links under a prefix](content.md#links-under-a-prefix)).

**Grant the licence, don't only name it.** `SITE.contentLicense` is what
manifold propagates onto every surface, but a claim on a page is not a grant.
Supply the grant as a repository file the way a real project does: a
`LICENSE-CONTENT` at the project root stating the content licence (its name and
deed URL), and a `LICENSE` for the code. Tidepool's are
[examples/tidepool/LICENSE-CONTENT](../../examples/tidepool/LICENSE-CONTENT)
(CC BY-SA 4.0) and [examples/tidepool/LICENSE](../../examples/tidepool/LICENSE)
(the verbatim Apache-2.0 text, with the copyright in
[examples/tidepool/NOTICE](../../examples/tidepool/NOTICE) — the Apache
convention), and — because it lives inside another project's repository — the
root [LICENSE](../../LICENSE) names `examples/` as separately granted so the
boundary is unambiguous. manifold has no root `LICENSE-CONTENT` of its own: it
publishes software, not writing, and a content grant for a library would be a
file with nothing to cover. Your project will need one. The conformance harness
(step 7) reads the grant and fails if the licence your pages claim is not the one
the repository actually gives.

## 3. Add content — `src/content.config.ts`

Define the `posts` collection with your own loader base and manifold's schema:

```ts
// examples/tidepool/src/content.config.ts
import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { postSchema } from '@maquinista-dev/manifold/content';

const posts = defineCollection({
  loader: glob({ base: './src/content/posts', pattern: '**/*.{md,mdx}' }),
  schema: ({ image }) => postSchema({ image }),
});
export const collections = { posts };
```

The schema enforces manifold's invariants: non-blank `title`/`description`,
`heroAlt` required whenever `heroImage` is set, `draft`/`placeholder` booleans
defaulting to `false`. Then write posts under the loader base. A note's
frontmatter carries at least `title`, `description`, and `pubDate`.

You **may** add frontmatter fields your templates read — they travel through to
the normalised post and stay type-visible. You **may not** redeclare the four
fields manifold derives — `id`, `filePath`, `sourceFormat`, `body` —
`normalizePost` throws and names the field if you do.

`draft: true` excludes a post from every surface in every build; a
`placeholder: true` post publishes normally but the release gate refuses it.
[examples/tidepool/src/content/posts/a-chart-not-yet-checked.md](../../examples/tidepool/src/content/posts/a-chart-not-yet-checked.md)
is a draft that exists so the conformance harness can prove nothing leaks.

## 4. Supply HTML templates

Templates are ordinary Astro components you own. There is no template
configuration language — the moment a consumer configures presentation through
manifold data instead of writing a component, manifold has grown a CMS, an
explicit non-goal.

- **Base layout** — call `buildDiscovery({ page, structuredData, site })` and emit
  what it returns: canonical, Open Graph, `twitter:card`, and optional JSON-LD.
  Manifold never infers *which* JSON-LD a page wants from its URL, so the page
  says so through `structuredData` — `{ kind: 'none' }` (the index),
  `{ kind: 'profile' }` (About, built from `SITE` alone), or `{ kind: 'post',
  post }`. See [examples/tidepool/src/layouts/BaseLayout.astro](../../examples/tidepool/src/layouts/BaseLayout.astro).
- **Post layout** — take the flat `PublishedPost`, never Astro's entry. The
  composition root normalises once at the edge (next step) and hands the layout
  the flat model, which is what keeps the template replaceable. See
  [examples/tidepool/src/layouts/NoteLayout.astro](../../examples/tidepool/src/layouts/NoteLayout.astro).
- **The footer, on every page**, must name the content licence and link its deed
  with `rel="license"`; manifold's `pageStatesLicence` check asserts it over
  every built page. Read the name and URL from `SITE.contentLicense`. See
  [examples/tidepool/src/components/Footer.astro](../../examples/tidepool/src/components/Footer.astro).
- **The homepage** — `src/pages/index.astro`. Composition-root glue: it passes
  `await getCollection('posts')` to Tidepool's own register helper
  (`src/lib/register.ts`), which drops drafts with `publishedOnly`, numbers the
  published notes oldest first, and supplies the same numbers to each note page.
  The homepage lists that order reversed, newest first, flattens each entry with
  `normalizePost`, then renders your own intro copy and the list. The register is
  this project's presentation, not part of the pipeline step 5 uses. The page
  requests no JSON-LD, so `BaseLayout`'s default `{ kind: 'none' }` stands. See
  [examples/tidepool/src/pages/index.astro](../../examples/tidepool/src/pages/index.astro).
- **The About page** — `src/pages/about.astro`. Pass `structuredData: { kind: 'profile' }`
  and manifold builds the ProfilePage + nested Person JSON-LD from `SITE` alone
  (deriving `Person.email` / `Person.sameAs` only when you set `contact` /
  `sameAs`). Write your own prose, and render the content-licence link from
  `SITE.contentLicense` with `rel="license"` — the same single source the footer
  and machine surfaces read, so the page can never claim a licence you did not
  grant. See [examples/tidepool/src/pages/about.astro](../../examples/tidepool/src/pages/about.astro).

Both content pages are ordinary Astro you own; write their prose however you like.

**Optional — keep page prose swappable.** To make the homepage/About copy
replaceable *without* editing the page component (the way a second project in
the same style could reskin it), lift that prose into a small typed module the
pages consume, exactly as they consume `SITE` — for example, a `src/editorial.ts`
module holding the homepage heading, intro, About prose, and licence *voice*,
while the licence *facts* stay in `SITE` so the surfaces cannot drift. It is a
project-organisation choice, not a manifold requirement — Tidepool writes its
prose inline instead, and both are conformant.

## 5. Wire the machine surfaces

Each route under `src/pages` is thin glue: it gathers posts and identity and
hands them to a manifold generator. On these machine surfaces (the feed and
both `llms*.txt`) the post pipeline is always
`newestFirst(publishedOnly(await getCollection('posts'))).map(normalizePost)`.
Tidepool's homepage adds its register order on top of `publishedOnly` (step 4);
the machine surfaces never do.

- `rss.xml.ts` — the one non-trivial adapter. It keeps what only a build has:
  Astro's Container, the MDX server renderer, and a `renderBody` closure that
  renders each note the way the site does. Manifold's `renderFeed` owns the
  sanitiser, the component-survival assertion, URL absolutising, and item
  assembly. See [examples/tidepool/src/pages/rss.xml.ts](../../examples/tidepool/src/pages/rss.xml.ts).
- `llms.txt.ts`, `llms-full.txt.ts` — gather posts (and the registry, for
  `llms-full`) and return `renderLlmsIndex` / `renderLlmsFull`.
- `robots.txt.ts` — pass your own welcome as `preamble`; manifold owns the
  syntax and the sitemap URL, you own the words.
- `posts/[...slug].md.ts` and `.mdx.ts` — read the file off disk (I/O manifold
  does not do) and return `renderSource`. The `.md`/`.mdx` split is manifold's
  `sourceExtension` claim about the bytes.

## 6. Register your own components

A component the machine surfaces cannot run needs a registry entry, in
`src/lib/component-fallbacks.ts`. The **shape** is manifold's
(`{ htmlFallback, textFallback, feedElement }`, the `data-component` marker, the
region scanner); the **contents** are yours. Tidepool registers one component,
`Callout`, where the first consumer registers `Diagram` and `Figure`. See
[examples/tidepool/src/lib/component-fallbacks.ts](../../examples/tidepool/src/lib/component-fallbacks.ts).

- `htmlFallback: null` when the component server-renders to static HTML the feed
  can carry verbatim; a function when it must be replaced for the feed.
- `textFallback` collapses it to a line for `llms-full.txt`.
- `feedElement` is the element whose survival in the sanitised feed proves the
  component rendered.

If your component's `feedElement` is not in manifold's base feed allow-list
(block prose HTML plus MathML), widen the allow-list for **your element** through
the `FeedSanitiserExtension` the RSS route passes. Tidepool's `Callout` renders
an `<aside>`, which the base list does not include, so its feed route adds
`{ tags: ['aside'] }` — the sanctioned way to add your renderer's element without
editing manifold code. Manifold re-validates that the addition can neither
execute nor fetch before merging it.

## 7. Verify

**There are two conformance commands, and which one you run depends on where you
are.** They are not interchangeable, and the difference is not stylistic: one of
them does not exist outside this repository.

### 7a. As an external consumer — the one you want

`pnpm run check:consumers` is **not available to you.** It is a script in
manifold's repository, it is not in the published tarball (`files` ships only
`dist` and `src`), and it needs a repository root you do not have. What ships to
you is the **`@maquinista-dev/manifold/verify` subpath**, and the conformance
check is a script *you* own, in *your* repository, running manifold's assertions
over *your* build.

It needs two parsers, and they are not optional garnish. If you copied § 1a's
manifest they are already declared and installed; this adds them to a project
that has not got them:

```bash
pnpm add --save-dev --save-exact yaml htmlparser2
```

**Do not replace them with regular expressions.** Both were hand-rolled here
first, and a cross-model review found **four** separate inputs that defeated
them — a `>` inside a quoted attribute, `<template>` content, an unterminated
`<!--`, and three valid YAML spellings of `draft: true`. Every one failed
*silently and in the unsafe direction*: the check reporting success over a page
that never states its licence, or a publication whose drafts were never
collected. A parser knows where a tag ends and which containers render; a regex
is guessing, and it guesses wrong in the direction you cannot see.

Copy this to `scripts/check-conformance.mjs` and wire it as
`"check:conformance": "node scripts/check-conformance.mjs"`:

```js
/**
 * Run manifold's contract assertions over this project's own build.
 *
 * manifold owns the rules; this file owns which build, which licence, and which
 * drafts they are judged against. Run it after `astro build`.
 */
import { readFile, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { parse as parseYaml } from 'yaml';
import { Parser } from 'htmlparser2';

import {
  draftLeaks,
  draftFileEmitted,
  pageStatesLicence,
  textStatesLicence,
  feedStatesLicence,
} from '@maquinista-dev/manifold/verify';

// --- what this project declares -------------------------------------------
// Point these at your own build output, your own posts, and your own licence.
const DIST = 'dist';
const POSTS = 'src/content/posts';
const MANIFEST = 'package.json';            // carries publishedSurfaces
const GRANT = 'LICENSE-CONTENT';            // the file that actually grants it
const LICENCE = {
  name: 'CC BY 4.0',
  deed: 'https://creativecommons.org/licenses/by/4.0/',
};

const findings = [];
const finding = (guideline, where, detail) => findings.push({ guideline, where, detail });

/** Every file under `dir`, relative, with `/` separators. */
async function walk(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join('/'));
}

/**
 * The text a reader actually sees, via a real HTML parser.
 *
 * Resist writing this as a regular expression. Four different inputs defeat the
 * obvious ones, and each failure is silent and in the unsafe direction — the
 * licence assertion *passing* over a page that never states its terms:
 *
 *   <a title=">CC BY 4.0">terms</a>   a `>` inside a quoted attribute
 *   <template>CC BY 4.0</template>    never rendered
 *   <!-- CC BY 4.0                    an unterminated comment
 *   <script>/* CC BY 4.0 *␟/</script>  code, not prose
 *
 * A parser knows where a tag ends and which containers render. This one skips
 * the non-rendered containers and lets htmlparser2 handle comments, which it
 * treats as comments to end-of-input when they are never closed.
 */
const NON_RENDERED = new Set(['script', 'style', 'template', 'noscript', 'head']);

/**
 * Is this element, and everything inside it, withheld from the reader?
 *
 * **This is a list, not a rule.** An earlier version of this comment claimed the
 * check covered "structural hiding" in general and left only CSS out of scope.
 * That was an overclaim, and a review found it: a closed `<dialog>` renders
 * nothing, is pure markup, and sailed straight through. The honest form is an
 * enumeration you can check against, so here it is in full. Withheld means
 * exactly:
 *
 *   1. the element is `script`, `style`, `template`, `noscript`, or `head`;
 *   2. it carries the Boolean `hidden` attribute;
 *   3. it carries `inert`;
 *   4. it is a `<dialog>` without `open`.
 *
 * **Everything else is out of scope, including things that plainly do not
 * render.** CSS is the obvious family — `style="display:none"`, a stylesheet
 * rule, `visibility: hidden`, zero size, off-screen positioning — and settling
 * any of those needs a layout engine, which is a browser rather than a starter
 * script. But so are `<details>` without `open` (which still shows its summary),
 * `aria-hidden` (assistive semantics, not rendering), and whatever HTML adds
 * next.
 *
 * Extend the list when you find a case that matters to you. Do not read it as a
 * complete account of what a reader sees, because no static check can be one.
 */
const isWithheld = (name, attribs) =>
  NON_RENDERED.has(name) ||
  attribs.hidden !== undefined ||
  attribs.inert !== undefined ||
  (name === 'dialog' && attribs.open === undefined);

function visibleText(html) {
  // A stack, not a name lookup: `hidden` is a property of one element, so the
  // close event has to know whether *that* element opened a withheld region.
  const withheld = [];
  let depth = 0;
  const out = [];
  const parser = new Parser(
    {
      onopentag(name, attribs) {
        const skip = isWithheld(name, attribs);
        withheld.push(skip);
        if (skip) depth += 1;
      },
      ontext(text) {
        if (depth === 0) out.push(text);
      },
      onclosetag() {
        if (withheld.pop()) depth -= 1;
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  return out.join(' ');
}

/**
 * The markup a reader's browser actually acts on: comments and non-rendered
 * containers removed, everything else byte-identical.
 *
 * This matters because the licence assertions look for a `rel="license"` deed
 * link, and they look for it in **markup** — a link is a structural thing, not a
 * string of visible text. But markup includes regions the browser never renders,
 * so a deed link inside `<!-- … -->` or `<template>` satisfies a naive search
 * while offering the reader nothing. Passing pre-filtered markup is what makes
 * "there is a licence link" mean "the reader was given one".
 *
 * Strip by source range rather than by regex, so a `>` inside an attribute
 * cannot end a region early — the same hazard as visibleText.
 */
function renderedMarkup(html) {
  const cuts = [];
  const withheld = [];
  let depth = 0;
  let openedAt = -1;
  const parser = new Parser(
    {
      onopentag(name, attribs) {
        const skip = isWithheld(name, attribs);
        withheld.push(skip);
        if (!skip) return;
        if (depth === 0) openedAt = parser.startIndex;
        depth += 1;
      },
      onclosetag() {
        if (!withheld.pop()) return;
        depth -= 1;
        if (depth === 0) cuts.push([openedAt, parser.endIndex + 1]);
      },
      oncomment() {
        cuts.push([parser.startIndex, parser.endIndex + 1]);
      },
    },
    { decodeEntities: false, withStartIndices: true, withEndIndices: true },
  );
  parser.write(html);
  parser.end();
  // An unterminated container or comment runs to end of input.
  if (depth > 0 && openedAt >= 0) cuts.push([openedAt, html.length]);

  let out = '';
  let at = 0;
  for (const [from, to] of cuts.sort((a, b) => a[0] - b[0])) {
    if (from < at) continue;
    out += html.slice(at, from) + ' ';
    at = to;
  }
  return out + html.slice(at);
}

/**
 * Every symbolic link under `dir`, relative, with `/` separators.
 *
 * `walk` keeps only `Dirent.isFile()` entries, and that is false for a symlink.
 * Astro's `glob()` loader delegates to tinyglobby, whose `followSymbolicLinks`
 * default is `true` — so the build loads a symlinked post that this script would
 * never see, and a symlinked draft leaks with the checker reporting success.
 */
async function symlinksIn(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isSymbolicLink())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'));
}

/**
 * Slugs of posts marked as drafts, parsed with a real YAML parser.
 *
 * Also resist a regular expression here. `  draft: true` (indented),
 * `draft : true`, `"draft": true`, `draft: True`, and `draft: true # note` are
 * all valid YAML that set the key, and a matcher tuned to one spelling returns
 * an *empty draft set* for the rest — after which every later assertion
 * cheerfully confirms that a leaked post is fine.
 */
async function scanPosts() {
  // Fail closed. A path typo or a moved loader base must not silently mean
  // "this publication has no drafts and owes no pages".
  if (!existsSync(POSTS)) {
    finding('Draft exclusion', POSTS,
      'the configured posts directory does not exist — refusing to report zero drafts from a path that is not there');
    return { drafts: [], published: [] };
  }
  // Refuse a post tree containing symlinks rather than enumerate a different set
  // of posts from the one the build loads. Following them safely would mean
  // resolving targets, guarding against cycles, and deciding what an escape from
  // the content root means — all of which this script would then be guessing at.
  // Saying so is the honest option, and it fails closed.
  for (const link of await symlinksIn(POSTS)) {
    finding('Draft exclusion', `${POSTS}/${link}`,
      'is a symbolic link. Astro follows these when loading content and this script does not, ' +
      'so the two would disagree about which posts exist — replace it with a real file, ' +
      'or extend this script to resolve links the way your build does');
  }

  const drafts = [];
  const published = [];
  for (const rel of await walk(POSTS)) {
    const ext = /\.(md|mdx)$/.exec(rel)?.[0];
    if (!ext) continue;
    const slug = rel.slice(0, -ext.length);
    const where = `${POSTS}/${rel}`;

    // The id Astro gives a content entry is NOT simply the path minus the
    // extension. The `glob()` loader honours a frontmatter `slug`, slugifies
    // every path segment, and collapses a trailing `/index`. So `Secret Note.md`
    // becomes `secret-note`, and a checker that assumed otherwise would look for
    // the wrong outputs — reporting a conforming post missing, and letting a
    // leaked draft through, which is the direction that matters.
    //
    // Rather than reimplement Astro's slugifier — internal behaviour that can
    // change under you — this REQUIRES the two identities to already agree, and
    // says so when they do not. Every segment must already be its own slug.
    if (!slug.split('/').every((segment) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(segment))) {
      finding('Published surfaces', where,
        `"${slug}" is not already slug-shaped, so Astro's entry id will differ from this path ` +
        '— rename the file to lowercase words joined by hyphens, or teach this script your mapping');
      continue;
    }
    if (slug === 'index' || slug.endsWith('/index')) {
      finding('Published surfaces', where,
        'Astro collapses a trailing /index into its parent, so this path is not the entry id — rename it');
      continue;
    }

    const raw = await readFile(join(POSTS, rel), 'utf8');
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(raw)?.[1];
    if (front === undefined) {
      finding('Draft exclusion', where, 'no front matter block — cannot tell whether this post is a draft');
      continue;
    }
    let parsed;
    try {
      parsed = parseYaml(front) ?? {};
    } catch (error) {
      finding('Draft exclusion', where, `front matter does not parse as YAML: ${error.message}`);
      continue;
    }
    if (parsed.slug !== undefined) {
      finding('Published surfaces', where,
        `declares a frontmatter slug (${JSON.stringify(parsed.slug)}), which overrides the path-derived entry id ` +
        '— this script cannot derive the resulting output paths, so it refuses to guess');
      continue;
    }
    const value = parsed.draft;
    if (value === true) drafts.push(slug);
    else if (value === undefined || value === false) published.push({ slug, ext });
    else {
      finding('Draft exclusion', where,
        `draft is ${JSON.stringify(value)}, which is neither true nor false — refusing to guess whether it is published`);
    }
  }
  return { drafts, published };
}

/** The machine surfaces this project claims to publish. */
async function declaredSurfaces() {
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'));
  const declared = manifest.publishedSurfaces;
  if (!Array.isArray(declared) || declared.length === 0) {
    // Fail closed. An absent declaration must not become an empty obligation,
    // or deleting the declaration deletes every surface assertion with it.
    finding('Published surfaces', MANIFEST,
      'declares no non-empty publishedSurfaces array — the declaration is the contract');
    return [];
  }
  return declared;
}

const { drafts, published } = await scanPosts();
const built = await walk(DIST);

// Every surface this project claims must actually be in the build. Without
// this, deleting a route deletes both the output and every assertion about it,
// and the check stays green over a publication that stopped publishing.
const present = new Set(built);
for (const surface of await declaredSurfaces()) {
  if (!present.has(surface)) {
    finding('Published surfaces', `${DIST}/${surface}`,
      'declared in publishedSurfaces but the build emitted no such file');
  }
}

// The DYNAMIC surfaces, which `publishedSurfaces` does not name: one HTML page
// and one verbatim raw source per published post (§ 5). The obligation has to
// come from the *content*, not from the build — a check that only looks at
// files which already exist cannot notice a whole route family disappearing,
// because deleting the route deletes the output and the assertion together.
for (const { slug, ext } of published) {
  const page = `posts/${slug}/index.html`;
  const raw = `posts/${slug}${ext}`;
  if (!present.has(page)) {
    finding('Published surfaces', `${DIST}/${page}`,
      `published post "${slug}" has no HTML page — the build stopped emitting per-post pages`);
  }
  if (!present.has(raw)) {
    finding('Published surfaces', `${DIST}/${raw}`,
      `published post "${slug}" has no verbatim ${ext} source — the build stopped emitting raw source`);
  }
}

// A claim on a page is not a grant: read the file that actually offers it.
if (!existsSync(GRANT)) {
  finding('Openness', GRANT,
    `pages claim ${LICENCE.name} but ${GRANT} does not exist — the claim is echoed, not granted`);
} else {
  findings.push(
    ...textStatesLicence(
      await readFile(GRANT, 'utf8'),
      GRANT,
      LICENCE,
      'the grant file must offer the licence the pages claim, not merely repeat it',
    ),
  );
}

for (const rel of built) {
  const where = `${DIST}/${rel}`;
  // A draft leaks by existing at all, whatever the file contains.
  findings.push(...draftFileEmitted(rel, drafts));

  const abs = join(DIST, rel);
  if (rel.endsWith('.html')) {
    const html = await readFile(abs, 'utf8');
    // From 0.2.0 pageStatesLicence excises comments, <template>, <head> (with
    // HTML's implicit head-to-body transition) and the raw-text family, so this
    // filter is no longer compensating for the package — it ADDS to it. Keep
    // it: `hidden`, `inert` and a closed `<dialog>` are yours to decide about,
    // and the package deliberately does not (see isWithheld above).
    //
    // Note what NEITHER of us models: insertion modes that discard the anchor
    // token, such as <select> or a <frameset> document. Both are editorial
    // checks over your own build, not defences against markup written to defeat
    // them. If you need that guarantee, parse your output with a reference
    // HTML5 parser and assert over the tree.
    const rendered = renderedMarkup(html);
    findings.push(...pageStatesLicence({ markup: rendered, text: visibleText(html) }, where, LICENCE));
    // Draft leaks are checked over the RAW markup on purpose: a draft slug hidden
    // in a comment is still a slug that shipped, and this check is looking for
    // disclosure, not for what renders.
    findings.push(...draftLeaks(html, where, drafts));
  } else if (rel === 'llms.txt' || rel === 'llms-full.txt') {
    const text = await readFile(abs, 'utf8');
    findings.push(...textStatesLicence(text, where, LICENCE, 'a text surface carries the terms with it'));
    findings.push(...draftLeaks(text, where, drafts));
  } else if (rel === 'rss.xml') {
    const xml = await readFile(abs, 'utf8');
    // Hand it the RAW xml. From 0.2.0 feedStatesLicence parses the feed itself:
    // it reads the *channel's own* <copyright> rather than the first match
    // anywhere, ignores a commented-out one, and preserves CDATA — which is a
    // perfectly ordinary way to write RSS character data. Do NOT run
    // renderedMarkup over XML first: HTML mode delivers a CDATA section as a
    // comment and cuts it, so a conforming feed would be rejected.
    findings.push(...feedStatesLicence(xml, where, LICENCE));
    findings.push(...draftLeaks(xml, where, drafts));
  } else if (rel.endsWith('.xml')) {
    findings.push(...draftLeaks(await readFile(abs, 'utf8'), where, drafts));
  }
}

if (findings.length > 0) {
  for (const f of findings) process.stderr.write(`[${f.guideline}] ${f.where}\n    ${f.detail}\n`);
  process.stderr.write(`${findings.length} finding(s)\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(
    `✓ conformance: ${published.length} post(s) complete, ${drafts.length} draft(s) excluded, ` +
      `every declared surface built, ` +
      `${LICENCE.name} propagated consistently.\n`,
  );
}
```

Run it after a build, with the type check in front of it:

```bash
pnpm run build
pnpm run check          # astro check — your TYPED use of the package
pnpm run check:conformance
```

**`pnpm run check` is not decoration here.** manifold ships `.d.ts` for every
subpath, so `astro check` is what proves your *typed* consumption still compiles
against the version you installed — a narrowed type or a removed export shows up
there, not in `check:conformance`, which only ever sees built output. The
in-repository harness (§ 7b) runs exactly this against `examples/tidepool` for
the same reason.

**Prove it can fail before you trust it passing.** Set `draft: true` on a post
that is already published, rebuild, and confirm the check reports the leak. A
conformance check only ever observed passing is not evidence of anything.

What you get, and what stays yours:

- **draft exclusion** — no drafted post appears on any surface, and no file is
  named for one;
- **content-licence propagation** — the licence your pages claim is the one your
  repository grants, and it says the same thing on every page, both `llms*.txt`,
  and the feed's `<copyright>`.

Your own policy checks — a JavaScript budget, a particular licence identity, a
reading measure — are yours to add or omit. You inherit manifold's rows, not
another publication's taste. As more assertions move behind the `verify` subpath,
they join this script by import; a version bump is how you get them.

### 7b. Inside the manifold repository — the in-repo harness

If you are working on manifold itself, the repository has its own two-sided
proof, which no external consumer can run:

```bash
pnpm run check:consumers
```

`check:consumers` ([scripts/check-consumers.mjs](../../scripts/check-consumers.mjs))
builds manifold, builds `examples/tidepool`, and asserts the boundary from both
directions:

- **it catches its own violation first** — a self-test proves the surface check
  fires before any consumer is judged by it;
- **manifold imports no file from any consumer** — every module specifier in
  `packages/engine/src` is checked;
- **the fixture builds and type-checks** — `astro build` plus `astro check`, so
  its *typed* use of manifold is a regression gate, not only its runtime output;
- **every declared surface is built**, including the dynamic per-post ones, so
  the whole post-route family cannot vanish silently;
- **the same contract checks as 7a**, over the fixture's `dist/`.

This is the repository's harness, not the consumer contract. External consumers
run **7a** from their own repositories.

## 8. Upgrade manifold

The upgrade steps and the version classes are the same for every consumer and
are kept in [upgrading](upgrading.md). What follows is the post-specific
history behind step 4. It is kept because it explains why the step names a
*role* rather than a script.

Five steps, and steps 3 and 4 are the ones that matter:

```bash
# 1. verify the new release archive's checksums in ../releases/, then upgrade
#    package.json, exact peers, and pnpm-lock.yaml atomically
pnpm exec manifold upgrade ../releases/maquinista-dev-manifold-0.5.0.tgz --dry-run
pnpm exec manifold upgrade ../releases/maquinista-dev-manifold-0.5.0.tgz
pnpm install --frozen-lockfile

# 2. rebuild
pnpm run build

# 3. type-check your consumption against the NEW version
pnpm run check

# 4. run YOUR conformance check — the § 7a script, under whatever name you gave it
pnpm run check:conformance

# 5. commit package.json and pnpm-lock.yaml together
```

The frozen install used by CI requires a lockfile that agrees with the
manifest. Update the lock before running it.

**Step 4 is the § 7a script — `check:conformance` is its name only if you took
the one § 7a suggests.** What the step actually requires is *the script in your
repository that runs `@maquinista-dev/manifold/verify` over your own `dist/`*.
Copy § 7a and you get that name for free. Wire those assertions into a check you
already had and you will have called it something else — in which case run yours,
and do not go looking for a script named `check:conformance` that your project
never had.

It is *not* `pnpm run check:consumers`: that one lives in manifold's repository,
is not in the published tarball, and does not exist in your project. Naming the
wrong one here is the kind of error that only surfaces when somebody follows the
upgrade literally — which is how this paragraph got its current shape. An
earlier revision said "the conformance harness", a review found that too vague
to run, and the fix named `check:conformance` flatly. A consumer site can keep
its own conformance assertions in a script such as `check:guidelines` —
it also enforces that publication's own editorial policy, so it was never going
to be called `check:conformance`. Step 4 stopped at `npm error Missing script`.
An over-specific pointer fails the same way a vague one does; both are fixed by
naming the *role* and giving the § 7a name as its default.

Step 3 catches what step 4 cannot: a narrowed type or a removed export breaks
your *compilation*, and the conformance script only ever sees built output — so
a build that no longer type-checks would sail past it. Together they are the
upgrade's safety net. If a new manifold version changed a rule
your build no longer satisfies, an assertion fails over your `dist/` with a
finding that names the surface. A change that stays within the contract leaves
every consumer green — which is the whole point of having more than one.

**Read the release note before you bump — it is
[CHANGELOG.md](../../CHANGELOG.md), in this repository.** Not just the release
announcement: the changelog is in the repository, entry by entry.
are deciding whether to upgrade there is nothing there to read. The changelog is
on the branch already, and every entry states its class.

You need the class because the version alone does not tell you whether an
upgrade is safe, and pre-1.0 it deliberately cannot: additive and corrective
changes share the `z` component, so `0.3.0 → 0.3.1` may be a new export or a bug
fix. The case that bites is a **peer bump** — a change to the exact `astro`,
`@mdx-js/mdx`, or `remark-math` pin is an *incompatible* change whatever the API
did, because it rejects you at install time until you move your own pin in the
same commit. The three-class table is in
[SPECS.md](../SPECS.md#versioning-and-compatibility).

If you are upgrading `examples/tidepool` inside the manifold repository instead,
there is no pin to bump to a published version: rebuild from source with
`pnpm run build:manifold` and run `pnpm run check:consumers` (§ 7b).
