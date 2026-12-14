# Posts and their build checks — API reference

Subpaths: `@maquinista-dev/manifold/content` (the post model) and
`@maquinista-dev/manifold/verify` (the draft and licence checks). The contract
and its reasons are in
[SPECS.md § Published content](../SPECS.md#published-content) and
[SPECS.md § Check classification](../SPECS.md#check-classification). The
step-by-step consumer chapter is [posts](../manual/posts.md).

A **post** is a dated entry in a `posts` collection. It is served at
`/posts/<id>/`, its source at `/posts/<id>.md` or `.mdx`, and every surface
lists posts newest first. For undated pages whose URLs you choose, use
[documents](documents.md) instead. A site may have both
([posts and documents together](../manual/content.md#posts-and-documents-together)).

Nothing here reads a file or fetches a URL. The route reads the collection and
the bytes; these functions decide what is admitted, what publishes, and whether
the build kept its promises.

## Exported names

From `@maquinista-dev/manifold/content`:

| Name | Kind | What it is |
|---|---|---|
| `postSchema({ image })` | function | The frontmatter schema (`astro/zod`), built with Astro's `image()` helper. |
| `PostFrontmatter` | type | `{ title; description; pubDate; updatedDate?; tags; draft; placeholder; heroImage?; heroAlt? }`. |
| `PostEntry` | type | `{ id; filePath?; body?; data: PostFrontmatter }` — the part of a `CollectionEntry<'posts'>` that manifold reads. |
| `PublishedPost` | type | The flat post: `id`, `filePath`, `sourceFormat`, `body`, then the frontmatter fields. |
| `PublishedCollection` | type | `PublishedPost[]`. |
| `ImageAsset` | type | Astro's `ImageMetadata`, the resolved hero image. |
| `SourceExtension` | type | `'.md' \| '.mdx'`. |
| `normalizePost(entry)` | function | Entry → `PublishedPost`, with the project's own frontmatter fields carried and typed. |
| `publishedOnly(entries)` | function | The entries whose `data.draft` is not `true`. |
| `newestFirst(entries)` | function | A new array, sorted by `data.pubDate`, newest first. |
| `sourceExtension(post)` | function | `'.md'` or `'.mdx'`, from the file name. |
| `sourceHref(post)` | function | `/posts/<id><extension>` — where the verbatim source is served, without a site prefix. |
| `isPublishedPlaceholder(entry)` | function | `true` for `placeholder: true` without `draft: true`. |

From `@maquinista-dev/manifold/verify`:

| Name | Kind | What it is |
|---|---|---|
| `Finding` | type | `{ guideline; where; detail }` — one failed assertion. |
| `Licence` | type | `{ name; deed }` — the licence name as surfaces print it, and its deed URL. |
| `draftFileEmitted(path, draftSlugs)` | function | A finding for a built file whose path names a draft. |
| `draftLeaks(text, where, draftSlugs)` | function | A finding for each draft slug that appears in `text`. |
| `pageStatesLicence({ markup, text }, page, licence)` | function | The page names the licence and links its deed with `rel="license"`. |
| `textStatesLicence(text, page, licence, why)` | function | A text surface names the licence and carries the deed URL. |
| `feedStatesLicence(xml, page, licence)` | function | The feed channel's own `<copyright>` names the licence and carries the deed URL. |

Every verify function returns `Finding[]`, empty when the check passes. The
caller decides what a finding means: fail the build, collect, or print.

## The schema

```ts
import type { ImageMetadata } from 'astro';
import { z } from 'astro/zod';
import {
  isPublishedPlaceholder,
  newestFirst,
  normalizePost,
  postSchema,
  publishedOnly,
  sourceExtension,
  sourceHref,
  type PublishedPost,
} from '@maquinista-dev/manifold/content';
import {
  draftFileEmitted,
  draftLeaks,
  feedStatesLicence,
  pageStatesLicence,
  textStatesLicence,
  type Finding,
  type Licence,
} from '@maquinista-dev/manifold/verify';

// In src/content.config.ts, Astro's schema callback supplies the image helper:
//   schema: ({ image }) => postSchema({ image })
// This stand-in has the same type, so the schema runs outside a build.
const image = () => z.custom<ImageMetadata>();
const schema = postSchema({ image });

const frontmatter = schema.parse({
  title: 'Tide tables',
  description: 'How to read a tide table.',
  pubDate: '2026-03-01',
}); // tags: [], draft: false, placeholder: false — the defaults
const blank = schema.safeParse({ title: ' ', description: 'x', pubDate: '2026-03-01' });
// blank.success === false: 'title cannot be blank'
```

In `src/content.config.ts`, pass `postSchema` Astro's `image` helper from the
collection's schema callback
([posts § 3](../manual/posts.md#3-add-content--srccontentconfigts)). The loader
is yours: which directory, which glob. The schema owns the invariants:

| Field | Rule |
|---|---|
| `title`, `description` | Required. Refused when blank after trimming: `title cannot be blank`, `description cannot be blank`. |
| `pubDate` | Required. Coerced to a `Date`, so `2026-03-01` in YAML is accepted. |
| `updatedDate` | Optional, coerced to a `Date`. |
| `tags` | A string array. Defaults to `[]`. |
| `draft`, `placeholder` | Booleans. Default to `false`. |
| `heroImage`, `heroAlt` | Optional. `heroAlt` is required whenever `heroImage` is set: `heroAlt is required whenever heroImage is set`. An empty `alt` would mark the image decorative, which is a different claim. |

A project may add its own frontmatter fields. It may not remove an invariant.

## From entry to post

```ts
// What getCollection('posts') returns. A real CollectionEntry<'posts'> fits the same shape.
const entries = [
  { id: 'tide-tables', filePath: 'src/content/posts/tide-tables.md', body: '# Tide tables\n',
    data: { ...frontmatter, mood: 'calm' } },
  { id: 'storm-log', filePath: 'src/content/posts/storm-log.mdx', body: '# Storm log\n',
    data: { ...frontmatter, title: 'Storm log', pubDate: new Date('2026-04-12'), mood: 'wild' } },
  { id: 'next-season', filePath: 'src/content/posts/next-season.md', body: '',
    data: { ...frontmatter, title: 'Next season', pubDate: new Date('2026-05-01'), draft: true, mood: 'calm' } },
];

// Every surface runs the same pipeline: drop drafts, newest first, flatten at the edge.
const posts = newestFirst(publishedOnly(entries)).map(normalizePost);
const latest: PublishedPost = posts[0]; // storm-log; next-season is a draft
const mood: string = posts[0].mood; // 'wild' — the project's own field, still typed

const format = sourceExtension(latest); // '.mdx', from the file name
const sourceUrl = sourceHref(latest); // '/posts/storm-log.mdx', prefix-free
// The release gate: refuse a placeholder that is not also a draft.
const blocked = entries.filter(isPublishedPlaceholder).map((entry) => entry.id); // []
```

**The pipeline.** Each surface route runs
`newestFirst(publishedOnly(entries)).map(normalizePost)` for itself. The draft
filter is repeated per surface on purpose, so one omission cannot leak a draft
everywhere. `publishedOnly` and `newestFirst` read `data`, so they work on
Astro's entries directly, before `normalizePost`. Neither mutates its input.

**`normalizePost`** flattens Astro's entry into the model your templates take,
so a layout or a card never needs Astro's `CollectionEntry`. Call it once, at
the route. The route keeps the entry for Astro's `render(entry)`.

- `id` and `filePath` come from the entry, `sourceFormat` from the file name,
  and `body` from the entry's body (an absent body becomes `''`).
- Your own frontmatter fields travel through and stay typed (`mood` above).
- It throws when the frontmatter declares one of the four derived fields:
  `posts/<id>: frontmatter declares "body", which the published model derives
  from the entry and its source file`. Rename your field.
- It throws when the entry has no `filePath`:
  `posts/<id>: has no filePath, so its source cannot be published verbatim`.

**`sourceExtension` and `sourceHref`** tell a reader which format the source is
in, from the file rather than from a guess. They throw on an entry with no
`filePath`, and on any other extension:
`unexpected source file "a.txt" — only .md and .mdx are published`.
`sourceHref` returns a prefix-free path. Under a
[site prefix](../manual/content.md#the-site-prefix), add the prefix with
`joinBase` when you render the link.

**`draft` and `placeholder` are two operations.** `draft: true` removes a post
from every surface in every build. `placeholder: true` does not filter anything:
a placeholder publishes in ordinary and preview builds. `isPublishedPlaceholder`
is the rule a release gate applies, on a release branch, to refuse one that is
not also a draft. Deciding when that gate runs is your release policy.

## Checking a build

```ts
const LICENCE: Licence = { name: 'CC BY 4.0', deed: 'https://creativecommons.org/licenses/by/4.0/' };
const drafts = entries.filter((entry) => entry.data.draft).map((entry) => entry.id); // ['next-season']
const footer = `<footer>Text: ${LICENCE.name}. <a rel="license" href="${LICENCE.deed}">Licence deed</a></footer>`;

const findings: Finding[] = [
  // A draft leaks by existing, whatever the file contains.
  ...draftFileEmitted('posts/next-season/index.html', drafts),
  ...draftLeaks('<a href="/posts/storm-log/">Storm log</a>', 'index.html', drafts),
  ...pageStatesLicence({ markup: footer, text: `Text: ${LICENCE.name}. Licence deed` }, 'index.html', LICENCE),
  ...textStatesLicence(`Licence: ${LICENCE.name} (${LICENCE.deed}).`, 'llms.txt', LICENCE,
    'a text surface carries the terms with it'),
  ...feedStatesLicence(`<rss><channel><copyright>${LICENCE.name} ${LICENCE.deed}</copyright></channel></rss>`,
    'rss.xml', LICENCE),
];
// One finding: posts/next-season/index.html is a built surface for a draft.
```

Run these over your own build output, after `astro build`. The
[posts chapter § 7a](../manual/posts.md#7a-as-an-external-consumer--the-one-you-want)
has a complete conformance script that walks `dist/`, collects draft slugs from
the posts' frontmatter, and runs every check.

### Drafts

`draftSlugs` are the ids of the posts with `draft: true`.

- **`draftFileEmitted`** reports a file that exists for a draft, whatever it
  contains: a draft's page or raw source publishes it in full without naming
  its own slug. Path segments are compared whole, and a slug with directories
  (`series/secret`) must match a contiguous run of them. The last segment loses
  its extension first. So `posts/secret/index.html` and `posts/secret.md` are
  reported for `secret`, and `posts/notes-on-drafts/index.html` is not reported
  for `drafts`.
- **`draftLeaks`** reports each slug that occurs anywhere in `text`, as a
  substring. Run it over the **raw** bytes of every page, `llms` file and feed:
  a slug in a comment still shipped. It errs towards reporting: a published
  `secret-sauce` is reported for a draft named `secret`. Give drafts slugs that
  do not occur inside published ones, or use the exact-path document check,
  [`draftOutputsAbsent`](navigation.md#draftoutputsabsent).

Both report under the guideline `Draft exclusion`.

### Licence statements

Which licence you grant is your decision. These check that every surface that
should carry it does. All three report under the guideline `Openness`.

- **`pageStatesLicence`** takes the page's `markup` and its visible `text`. It
  reports a page whose text does not name `licence.name`, and a page with no
  `<a rel="license">` whose `href` is exactly `licence.deed`. A deed link inside
  a comment, `<template>`, `<head>` content or a raw-text element (`script`,
  `style`, `noscript`, `title`, `textarea`, …) does not count, because no reader
  receives it. Entities are decoded and whitespace is collapsed, so
  `CC&nbsp;BY&nbsp;4.0` names the licence.
- **`textStatesLicence`** reports text that does not name the licence, and text
  that does not carry the deed URL as a **whole** token. Trailing `.`, `,`, `;`
  or `:` and enclosing brackets are allowed; `…/by/4.0/legalcode` is not the
  deed. `why` is the reason your finding states.
- **`feedStatesLicence`** reads the channel's own `<copyright>`, as XML. One
  inside an `<item>` or a comment does not count, and CDATA is read as text. It
  reports a feed with no channel `<copyright>`, and otherwise applies
  `textStatesLicence` to it.

These are editorial checks over your own build. They model the places a
licence link is left by mistake. They are not a defence against markup written
to defeat them.

## Not covered here

- **The surfaces themselves.** `renderFeed`, `renderLlmsIndex`,
  `renderLlmsFull`, `renderRobots` and `renderSource` (`/surfaces`) are wired in
  [posts § 5](../manual/posts.md#5-wire-the-machine-surfaces). The feed's
  sanitiser and component checks are in [render](render.md).
- **Page metadata.** `buildDiscovery` (`/metadata`) is used in
  [posts § 4](../manual/posts.md#4-supply-html-templates).
