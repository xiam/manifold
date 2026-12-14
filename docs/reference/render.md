# Rendering, fallbacks and the feed sanitiser — API reference

Subpath: `@maquinista-dev/manifold/render`. The contract and its reasons are in
[SPECS.md § Renderers and the component registry](../SPECS.md#renderers-and-the-component-registry),
and what the sanitiser guarantees, against whom, is in
[SPECS.md § The feed-sanitiser boundary](../SPECS.md#the-feed-sanitiser-boundary).
`componentRegions` and `withHtmlFallbacks` ship on this subpath alongside the
rest of the rendering helpers.

This subpath owns what happens to a post **after** the project rendered it. A
machine surface cannot run a component, so each component needs a meaning in
plain text and, for the feed, markup a reader can safely show. The project
supplies its components, a registry that says what each one means, and the
rendered HTML. manifold flattens, sanitises and checks.

Most consumers never call these functions directly. `renderFeed` and
`renderLlmsFull` (`/surfaces`) call them for every post. The consumer writes the
registry and, if its components need more than the base allow-list, a
`FeedSanitiserExtension`. The functions are exported so that a project's own
checks ask the same questions the same way.

Nothing here reads a file, fetches a URL or renders a component.

## Exported names

| Name | Kind | What it is |
|---|---|---|
| `COMPONENT_MARKER` | const | `'data-component'` — the attribute a component stamps on its outermost element, with its registry name as the value. |
| `ComponentFallback` | type | `{ htmlFallback; textFallback; feedElement }` — what one component means on a surface that cannot run it. |
| `ComponentRegistry` | type | `Record<string, ComponentFallback>` — every component a project's posts may use. |
| `ComponentRegion` | type | `{ name; start; end }` — one marked component's element, as offsets into the HTML string. |
| `markedComponents(html)` | function | The `data-component` names in rendered HTML, in document order. |
| `componentRegions(html)` | function | Each marked element's name and extent, in document order (an ancestor before its descendants). |
| `withHtmlFallbacks(html, registry)` | function | Replace each component that has an `htmlFallback` with what the fallback returns. |
| `plainMarkdown(body, { where, mdx, registry })` | function | Flatten an `.mdx` body to plain Markdown through the registry's `textFallback`s. |
| `FeedSanitiserExtension` | type | `{ tags?; attributes? }` — what a project adds to the feed allow-list. |
| `feedSanitiserPolicy(extension?, base?)` | function | The `sanitize-html` options for one feed: the base policy plus a validated extension. |
| `assertComponentsSurvived({ rendered, sanitised, slug, registry })` | function | Throw unless every component instance in `rendered` survived into `sanitised` with its `feedElement`. |
| `assertSameOriginFetches(html, origin, slug)` | function | Throw if any `<img src>` would make a reader fetch from another origin. |
| `assertInertBaseAllowList(baseAttributes)` | function | Throw unless every base attribute is positively classified as inert. Runs once at module load. |

The three `assert*` functions **throw**; they do not return findings. A failure
here is a post that would syndicate with a hole in it or a request to a third
party, so the build stops. `assertComponentsSurvived` and
`assertSameOriginFetches` name the post (`posts/<slug>: …`).

## The registry

```ts
import {
  COMPONENT_MARKER,
  assertComponentsSurvived,
  assertInertBaseAllowList,
  assertSameOriginFetches,
  componentRegions,
  feedSanitiserPolicy,
  markedComponents,
  plainMarkdown,
  withHtmlFallbacks,
  type ComponentRegion,
  type ComponentRegistry,
  type FeedSanitiserExtension,
} from '@maquinista-dev/manifold/render';

// A fallback reads literal string props only; anything else reads as empty.
const asText = (value: unknown): string => (typeof value === 'string' ? value : '');

const COMPONENTS: ComponentRegistry = {
  // Server-renders static HTML, so the feed carries its own render.
  Note: {
    htmlFallback: null,
    feedElement: 'aside',
    textFallback: (props) => `[note] ${asText(props.note)}`,
  },
  // Renders a <canvas> a feed cannot show, so the feed carries a picture instead.
  Chart: {
    htmlFallback: () =>
      `<figure ${COMPONENT_MARKER}="Chart"><img src="/charts/latency.png" alt="Latency by week"></figure>`,
    feedElement: 'img',
    textFallback: (props) => `[chart: ${asText(props.caption)}]`,
  },
};
```

A registry entry has three fields. Their names are manifold's and not the
project's to rename. The **contents** are the project's: manifold never
hard-codes a component name.

- **`htmlFallback`** — `null` when the component server-renders to static HTML
  that a feed can carry as it is. Otherwise a function that takes the
  component's **rendered region** (not its props: the feed only has HTML) and
  returns the markup the feed carries instead.
- **`textFallback`** — the component's meaning as plain text, for
  `/llms-full.txt`. It takes the component's props. It is never `null`: a
  diagram with no markup and no text is a hole.
- **`feedElement`** — the element the component's feed markup must contain. Its
  survival inside the component's own region is the proof that the component
  rendered.

A component must stamp `data-component="<Name>"` on its outermost element. The
marker is how every surface finds it again after rendering. In Astro:
`<aside data-component="Note">…</aside>`. Use `COMPONENT_MARKER` rather than the
literal when you build markup in code.

## Finding components in rendered HTML

```ts
// What the project's renderBody returned for one post.
const rendered =
  '<p>Intro.</p>' +
  '<aside data-component="Note"><p>Times are local.</p>' +
  '<div data-component="Chart"><canvas></canvas></div></aside>';

const names: string[] = markedComponents(rendered); // ['Note', 'Chart']
const regions: ComponentRegion[] = componentRegions(rendered); // [{ name: 'Note', start: 13, end: 124 }, …]
const forFeed = withHtmlFallbacks(rendered, COMPONENTS);
// The Note keeps its own render. The Chart inside it becomes its <figure>.
```

`markedComponents` and `componentRegions` parse the HTML with manifold's own
parser. A marker-shaped string inside another attribute's value is not a
marker. `start` is the offset of the element's opening `<`; `end` is the offset
just after its closing tag (or after the tag itself, for an element with no
closing tag). An ancestor always comes before its descendants.

`withHtmlFallbacks`:

- replaces each region whose registry entry has an `htmlFallback`, passing the
  fallback that region's exact markup;
- skips a region only when an ancestor was **replaced**. A component nested in
  an outer component with `htmlFallback: null` still gets its own fallback;
- leaves a component with no registry entry alone. `assertComponentsSurvived`
  refuses it later;
- **throws** when a replacement does not carry the marker of the component it
  replaced: `the html fallback for <Bad> returned markup that does not carry
  data-component="Bad", …`. A fallback replaces what a component renders, not
  the fact that it rendered.

A replacement is sanitised like everything else. A fallback cannot carry markup
past the allow-list.

## Flattening MDX to plain text

```ts
const source = [
  "import data from './latency.json';",
  '',
  '# Latency',
  '',
  '<Note note="Times are local." />',
  '',
  'Read the *weekly* numbers below.',
  '',
].join('\n');
const text = plainMarkdown(source, { where: 'posts/latency.mdx', mdx: true, registry: COMPONENTS });
// '# Latency\n\n[note] Times are local.\n\nRead the *weekly* numbers below.\n'
const markdown = plainMarkdown('# Plain {not an expression}\n', { where: 'posts/plain.md', mdx: false, registry: COMPONENTS });
// A .md body is returned unchanged.
```

`plainMarkdown` is what `renderLlmsFull` and `renderDocumentLlmsFull` call on
each body. With `mdx: false` it returns the body unchanged. With `mdx: true` it
parses the body with `@mdx-js/mdx` and `remark-math` and edits the source in
place: everything it does not replace keeps its exact bytes.

| Construct | Result |
|---|---|
| `import` / `export` | Removed, with the blank lines after it. |
| A registered component (`<Note … />`, `<Chart>…</Chart>`) | Replaced by its trimmed `textFallback(props)`. Its children are not visited. |
| A lowercase element (`<div>`) | Left as written: Markdown allows raw HTML. |
| An MDX comment (`{/* … */}`) | Removed. |

It throws, naming `where`, on:

| Problem | Example message fragment |
|---|---|
| A component not in the registry | `uses <Foo> but it is not registered in the component registry` |
| A `{…}` expression in prose | ``contains a `{…}` expression, which has no meaning on a surface with no runtime`` |
| A `<>` fragment | `contains a <> fragment, which nothing outside MDX can read` |
| A spread of props (`<Foo {...props} />`) | `<Foo> spreads its props, so no surface without a runtime can say what it contains` |
| A `textFallback` that reads a prop written as an expression (`caption={x}`) | ``the text fallback for <Note> reads `note`, which is written as an expression`` |
| A `textFallback` that returns empty text | `the text fallback for <Note> is empty` |
| A body MDX cannot parse | `MDX could not parse it (…)` |

An expression prop is legal as long as the fallback does not read it: a
`src={chart}` asset beside a literal `alt` is fine. manifold observes which
props the fallback reads; it does not guess. Finally, the output is parsed
again: it must contain no MDX-only construct and must contain every fallback
text, or the call throws.

`@mdx-js/mdx` is manifold's parser here. It is also your compiler only when
your Astro config names the unified processor; see
[mathematics](../manual/content.md#mathematics) and
[SPECS.md § Dependency policy](../SPECS.md#dependency-policy-which-dependencies-become-peers).

## The feed sanitiser policy

```ts
// This publication's additions: an <aside> for its notes, inert SVG for its diagrams.
const extension: FeedSanitiserExtension = {
  tags: ['aside', 'svg', 'path'],
  attributes: { svg: ['viewBox', 'role', 'aria-label'], path: ['d', 'fill', 'stroke'] },
};
// renderFeed builds this policy for every item from the same extension. Calling it
// yourself, for example in a unit test, refuses a bad extension before any build.
const policy = feedSanitiserPolicy(extension, new URL('https://tide.example.org/posts/latency/'));
const allowedTags: string[] = policy.allowedTags; // the base tags, then 'aside', 'svg', 'path'
```

`feedSanitiserPolicy(extension, base)` returns the options object `renderFeed`
passes to `sanitize-html` for one item. The sanitiser itself is not an input: a
consumer cannot pass a weaker one. `base` is the post's own URL. With it, the
policy makes `<a href>` and `<img src>` absolute against that URL, so a feed
reader cannot resolve them against its own page.

**The base policy** is manifold's and is the same for every consumer:

- block prose (`h2`–`h6`, `p`, lists, `blockquote`, `figure`, `pre`, `code`,
  tables, `a`, `img` and inline phrasing) and the **MathML** element set, so an
  equation reaches a feed reader as markup;
- `id` and `data-component` on every element, so footnote links and component
  markers survive;
- the URL schemes `http`, `https`, `ftp`, `mailto` and `tel`, stated
  explicitly. A `javascript:` link loses its `href`;
- anything not on the list is discarded. `srcset` is dropped on purpose; one
  absolute `src` is sent.

**An extension only adds**, and every entry is validated before it is merged.
`feedSanitiserPolicy` throws on the first refused entry:

| Entry | Refused because | Example message fragment |
|---|---|---|
| A tag that is not a vetted-inert element or a base tag (`iframe`, `script`, `animateColor`, `foreignObject`, `use`) | Only elements manifold has classified inert may be added | `<iframe> is not one of the elements the feed has vetted as inert for syndication` |
| A custom-element name (`x-chart`) | A reader's document could upgrade and run it | `<x-y> is a custom-element name` |
| An `on*` attribute | Event handler | `` `onload` on <svg> is an event handler `` |
| `is` | Customized built-in | `names a customized built-in` |
| `style` | Styling would reach the reader's own page | `carries styling into the reader's own page` |
| A URL-bearing attribute (`href`, `src`, `xlink:href`, `xml:base`, …) | The feed absolutises only `a[href]` and `img[src]` | `names a URL, which the feed resolves from a fixed list it would not cover` |
| Any other attribute not in an inert category (`attributionsrc`) | Only ARIA and `role`, `data-*`, CSS presentation attributes and a vetted structural set (`viewBox`, `d`, `x`, `cx`, …) may be added | `is not one of the attributes the feed has vetted as inert for syndication` |

The elements an extension may add are the inert SVG shapes, containers and text
(`svg`, `g`, `defs`, `marker`, `path`, `circle`, `ellipse`, `rect`, `line`,
`polyline`, `polygon`, `text`, `tspan`, `title`, `desc`) and `aside`. A new
element joins only by a manifold change that vets it.

**The values of added attributes are checked too**, while the item is
sanitised. The sanitiser then throws, and `renderFeed` names the post:

- a `url()` in any added attribute must be a same-document `#fragment`.
  `fill="url(#gradient)"` passes; `fill="url(https://tracker.invalid/x)"` is
  refused;
- in a CSS presentation attribute (`fill`, `stroke`, `transform`, …), every
  function must be on a closed list of colour and geometry functions (`rgb`,
  `hsl`, `oklch`, `calc`, `translate`, `rotate`, …). `var()` and `image-set()`
  are refused.

These value checks apply only to the attributes an extension added, on the
element it named. The base policy holds no CSS-valued attribute, and its two
URL attributes have their own guards.

## The checks after sanitising

```ts
// The feed item after sanitising: URLs are absolute, and both components survived.
const sanitised =
  '<p>Intro.</p>' +
  '<aside data-component="Note"><p>Times are local.</p>' +
  '<figure data-component="Chart"><img src="https://tide.example.org/charts/latency.png" alt="Latency by week" /></figure></aside>';

// renderFeed runs both checks on every item. Each throws; neither returns findings.
assertComponentsSurvived({ rendered: forFeed, sanitised, slug: 'latency', registry: COMPONENTS });
assertSameOriginFetches(sanitised, new URL('https://tide.example.org'), 'latency');

// Runs once when /render loads, over the engine's own base. Exported for tests.
assertInertBaseAllowList({ a: ['href', 'title'], img: ['src', 'alt'] });
```

`renderFeed` runs these on every item, in this order: `withHtmlFallbacks` on the
project's render, sanitise with `feedSanitiserPolicy`, then
`assertComponentsSurvived` and `assertSameOriginFetches`.

**`assertComponentsSurvived`** takes its inventory from `rendered` (after
`withHtmlFallbacks`), not from the sanitised output, because a component the
sanitiser discarded entirely would otherwise raise no question. It throws when:

- a marked component is not in the registry:
  `posts/<slug>: <Zed> is not registered in the component registry`;
- a component rendered more times than survived. Instances are counted, not
  names: `<Note> rendered 1 time(s) but 0 survived into the feed`;
- a surviving component's own region does not contain its `feedElement`.
  Elements inside a nested component's region do not count for the outer one:
  `<Note> rendered but its <aside> is not inside it in the feed`.

**`assertSameOriginFetches`** resolves every `<img src>` against `origin` and
throws when the result is on another origin:
`posts/<slug>: <img src="https://t.invalid/p.gif"> would make every reader of
this item fetch from https://t.invalid`. A value that cannot be resolved is also
refused. `<a href>` is not checked: a person chooses to follow a link, so a
post may cite any site.

**`assertInertBaseAllowList`** puts every attribute of a base allow-list into a
positive class: a URL attribute with its guards (`a[href]`, `img[src]`), the
sanctioned non-CSS `math[display]`, or a name classified inert (`alt`, `title`,
`id`, `class`, ARIA, `data-*`, …). Anything else throws, for example
`img[attributionsrc]` or `svg[fill]`. The module runs it over its own base when
it loads, so a manifold change that widened the base unsafely could not ship.
A consumer has no reason to call it except in a test.

## Not covered here

- **Rendering a component.** Astro's `render()` exists only inside a project's
  build, so the project renders each post through the `renderBody` closure it
  passes to `renderFeed` ([posts](../manual/posts.md#5-wire-the-machine-surfaces)).
- **Markup written to defeat the checks in a reader's own document.** The
  sanitiser boundary is stated as a property with a stop condition in
  [SPECS.md](../SPECS.md#the-feed-sanitiser-boundary); read it before you
  propose a new guard.
- **Verification over the built site.** That is `/verify`; see
  [posts](posts.md#checking-a-build) and
  [navigation](navigation.md#checking-the-build-output).
