/**
 * The **surfaces** division of the reusable publishing engine.
 *
 * The generators for everything this site publishes that is not a page: the
 * full-content feed, the two `llms*.txt` files, and `robots.txt`. Each is a
 * function from one input object to a `Response`, and each reads only the fields
 * it needs — so a project's route file is glue that gathers inputs and returns
 * what comes back. See "Renderers and the component registry" in
 * `docs/SPECS.md`.
 *
 * Two boundaries hold this apart from the project:
 *
 * - **Rendering a component is a project capability.** Astro's `render()` lives
 *   in a virtual module that exists only inside a project's build, so the feed
 *   takes a `renderBody` closure over the Container its route creates. The
 *   engine never imports the Container or the MDX server renderer.
 * - **Editorial voice is a project input.** The licence *terms* are derived from
 *   `contentLicense`, but the sentences explaining what they permit are the
 *   publication's own words, and so is the welcome in `robots.txt`. Both arrive
 *   as inputs rather than being written into the engine, or a second consumer
 *   would publish this site's opinions under its own name.
 */

import rss from '@astrojs/rss';
import sanitizeHtml from 'sanitize-html';

import {
  documentSource,
  joinBase,
  normalizeBase,
  normalizePublicationPath,
  publishedDocuments,
  sourceHref,
  type CatalogDocument,
  type DocumentCatalog,
  type PublishedCollection,
  type PublishedDocument,
  type PublishedPost,
  type StaticResource,
} from './content.js';
import {
  assertComponentsSurvived,
  assertSameOriginFetches,
  feedSanitiserPolicy,
  plainMarkdown,
  withHtmlFallbacks,
  type ComponentRegistry,
  type FeedSanitiserExtension,
} from './render.js';

/**
 * The site-input fields the surface renderers read — the structural subset of a
 * project's `SiteConfig`, named here so the engine depends on a shape rather
 * than on one project's object.
 */
export type PublishingSite = {
  /** Absolute origin URL. Every machine surface fails without it. */
  site: string;
  /**
   * The site prefix, the same value as Astro's `base` and the catalog's
   * `base`. Optional; absent means the domain root. Canonicalised by
   * `normalizeBase` from the `…/content` subpath.
   */
  base?: string;
  title: string;
  description: string;
  /** BCP-47 language, for the feed's `<language>`. */
  lang: string;
  contentLicense: {
    name: string;
    url: string;
    /**
     * What the licence permits, in the publication's own words — one entry per
     * line. A licence name and a URL are a reference; these are the sentences a
     * reader of a file read away from the site actually acts on, and they differ
     * per licence, so the engine never writes them.
     */
    summary: string[];
  };
};

/**
 * A project scalar, as an XML text node rather than as XML.
 *
 * `customData` is a raw fragment the feed serializer inserts verbatim, so every
 * value interpolated into it is markup until it is escaped. These are typed
 * `string` inputs from a consumer's own config — an ampersand in a licence name
 * is ordinary, not an attack — and unescaped they can close an element early:
 * a language of `en & <oops>` produced an `<oops/>` element and nested the
 * `<copyright>` inside the `<language>`.
 */
const xmlText = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Where this site's URLs start: the bare origin, and the canonical prefix.
 *
 * Every path a surface publishes is prefix-free and site-root-relative — a
 * post's `/posts/<id>/`, a catalog path, a local resource — and the prefix is
 * applied once, here, when the path becomes an absolute URL. See "The site
 * prefix" and "Surface and metadata URLs under a prefix" in `docs/SPECS.md`.
 */
type SiteRoot = {
  /** The bare origin, for same-origin judgements. A prefix is not an origin. */
  readonly origin: URL;
  /** The canonical prefix (`normalizeBase`): `/` for the domain root. */
  readonly base: string;
};

const rootOf = (site: PublishingSite): SiteRoot => ({ origin: new URL('/', site.site), base: normalizeBase(site.base) });

/**
 * A prefix-free path as the path a reader requests: `joinBase` under a prefix,
 * and the path exactly as given at the root. The root case does not call the
 * helper at all, so no input that published before can be refused or respelled
 * now — root-prefix output is byte-identical by construction, not by test alone.
 */
const prefixed = (path: string, root: SiteRoot): string => (root.base === '/' ? path : joinBase(root.base, path));

/**
 * A prefix-free path as this site's absolute URL. Never `new URL(path, home)`:
 * a path that starts with `/` replaces the whole of the base's path, so the
 * prefix would silently fall away.
 */
const urlOf = (path: string, root: SiteRoot): URL => new URL(prefixed(path, root), root.origin);

/** A path as robots.txt pattern text that matches only itself: a literal `*` is `%2A` (RFC 9309, section 2.2.3). */
const robotsLiteral = (path: string): string => path.replace(/\*/g, '%2A');

/** Every machine surface is line-oriented plain text, served as such. */
const textResponse = (body: string): Response =>
  new Response(body, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

/**
 * One post's source, served as the format it is.
 *
 * The bytes are the caller's: reading a file is I/O, which the engine does not
 * do, and "verbatim" means the author's bytes rather than a reconstruction from
 * frontmatter — YAML coerces dates and drops comments, so a rebuilt file would
 * render the same and not *be* the same text.
 *
 * What is the engine's is the claim this response makes about those bytes.
 * `text/markdown` is correct and only half-effective, which is worth saying
 * rather than implying: a static build's header travels no further than the dev
 * server, and a host decides the rest from the file extension. It is set anyway,
 * because it is right where it applies and costs nothing where it does not.
 */
export const renderSource = (source: string): Response =>
  new Response(source, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });

/** One line, whatever the author wrote. A list of links is a line-oriented format. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Link text ends at the first unescaped `]`, and a title is allowed to contain one. */
const linkText = (title: string): string => oneLine(title).replace(/([[\]\\])/g, '\\$1');

/** `YYYY-MM-DD`, the same spelling the frontmatter uses. */
const isoDate = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * A URL as a Markdown link destination that parses back to exactly that URL.
 *
 * The catalog admits URLs a bare `(…)` destination cannot carry: a canonical
 * path keeps `(` and `)` (which `encodeURIComponent` leaves alone), and an
 * external URL may hold an unbalanced `)` or a query like `?a=1&copy=2`, which
 * a CommonMark parser decodes as the character reference `&copy;`. Either one
 * makes the link point somewhere the catalog never admitted. Backslash escapes
 * are the one repair that changes no URL: percent-encoding a parenthesis or an
 * ampersand would be a different URL to the server that receives it.
 *
 * The document lines always use this. A post line uses it only under a prefix:
 * a prefix may hold `(` or `)` (`/kestrel)` is canonical), which would end or
 * swallow the destination, while at the root a post line keeps its exact
 * 0.2.2 bytes.
 */
const linkDestination = (url: string): string =>
  url.replace(/[()\\]/g, '\\$&').replace(/&(?=#[0-9]{1,7};|#[xX][0-9a-fA-F]{1,6};|[A-Za-z][A-Za-z0-9]*;)/g, '\\&');

/** One post's line in an index: its title, linked absolutely, and its authored summary. */
function postIndexLine(post: PublishedPost, root: SiteRoot): string {
  const url = urlOf(`/posts/${post.id}/`, root).href;
  return `- [${linkText(post.title)}](${root.base === '/' ? url : linkDestination(url)}): ` + oneLine(post.description);
}

/** One post, in full, as a section of a full-text file. */
function postFullSection(post: PublishedPost, root: SiteRoot, registry: ComponentRegistry): string {
  const body = plainMarkdown(post.body, {
    where: `posts/${post.id}${post.sourceFormat}`,
    mdx: post.sourceFormat === '.mdx',
    registry,
  });

  return [
    // A thematic break, so the boundary between posts is a structure and not a
    // convention about heading levels. Post bodies start at `##`; the `#`
    // belongs to the title, on the page and here.
    '---',
    '',
    `# ${post.title}`,
    '',
    `Published: ${isoDate(post.pubDate)}`,
    ...(post.updatedDate ? [`Updated: ${isoDate(post.updatedDate)}`] : []),
    `URL: ${urlOf(`/posts/${post.id}/`, root).href}`,
    '',
    body.trim(),
    '',
  ].join('\n');
}

/**
 * `/llms.txt` — the index, for a machine.
 *
 * A complete list of every published post with its authored summary, which is a
 * different artifact from a curated reading order and is deliberately not one:
 * this is full coverage. The summary is the `description` the author wrote,
 * which is the whole reason that field is authored rather than truncated from
 * the body.
 *
 * URLs are absolute. A file like this is read away from the site that served it,
 * often with no memory of where it came from.
 */
export function renderLlmsIndex({ posts, site }: { posts: PublishedCollection; site: PublishingSite }): Response {
  const root = rootOf(site);

  /*
   * The raw-source rule is stated once, here, rather than repeated as a second
   * link on every entry. A reader of this file can apply a rule; a hundred extra
   * URLs are noise.
   *
   * The licence is stated for the same reason and in the same place: this file
   * is read away from the site, so the terms have to travel with it rather than
   * sit in a footer the reader never sees.
   */
  const body = [
    `# ${site.title}`,
    '',
    `> ${oneLine(site.description)}`,
    '',
    "Every post's Markdown source is published at its own path with `.md` or `.mdx`",
    `in place of the trailing slash. ${urlOf('/llms-full.txt', root).href} is every`,
    'post in full, in one file.',
    '',
    `Content is licensed ${site.contentLicense.name} — ${site.contentLicense.url}`,
    ...site.contentLicense.summary,
    '',
    '## Posts',
    '',
    ...posts.map((post) => postIndexLine(post, root)),
    '',
  ].join('\n');

  return textResponse(body);
}

/**
 * `/llms-full.txt` — every published post, in full, in one file.
 *
 * The Markdown body rather than the rendered page: no navigation, no layout, no
 * markup to strip back off. That is the whole point of keeping Markdown as the
 * source of truth.
 *
 * `.mdx` posts are flattened first. A component cannot run here and leaves
 * nothing behind if it is simply removed, so each one is replaced by what the
 * registry says it means — see `plainMarkdown`, which refuses rather than
 * degrades.
 */
export function renderLlmsFull({
  posts,
  site,
  registry,
}: {
  posts: PublishedCollection;
  site: PublishingSite;
  registry: ComponentRegistry;
}): Response {
  const root = rootOf(site);

  const sections = posts.map((post) => postFullSection(post, root, registry));

  const text = [
    `# ${site.title}`,
    '',
    `> ${oneLine(site.description)}`,
    '',
    `Every published post in full, newest first. The index is at ${urlOf('/llms.txt', root).href}.`,
    '',
    // Stated here as well as in the index, because this file is complete on its
    // own and is the one a reader keeps. A licence in the other file is a licence
    // they do not have.
    `Content is licensed ${site.contentLicense.name} — ${site.contentLicense.url}`,
    ...site.contentLicense.summary,
    '',
    ...sections,
  ].join('\n');

  return textResponse(text);
}

/**
 * `/robots.txt` — the welcome, not the fence.
 *
 * A generated surface rather than a static file so the sitemap URL is derived
 * from the site origin and cannot name a domain this build does not serve.
 *
 * The engine owns the mechanism — comment syntax, the single `User-agent` group,
 * the sitemap pointer — and the project owns what the welcome says. `preamble`
 * arrives as plain sentences and is commented here; an empty entry is a blank
 * comment line.
 *
 * **Every physical line is commented, not every entry.** robots.txt is
 * line-oriented, so a newline inside one entry ends the comment: an entry of
 * `"Welcome\nDisallow: /private"` emitted `# Welcome` and then a live
 * `Disallow:` directive, which is project prose becoming a crawl rule. Splitting
 * on the line break is what makes the mechanism the engine's rather than a rule
 * the project has to remember.
 *
 * **Under a prefix the file claims only the prefix.** `Allow:` names the
 * prefix's own root and the sitemap is the prefixed one, so a host that serves
 * or merges this file at its origin's `/robots.txt` — the only place a crawler
 * reads one — publishes no rule about paths this site does not own. At the
 * root prefix both are exactly what they were.
 *
 * **An `Allow:` value is a pattern, not a path.** RFC 9309 reads `*` in a rule
 * as a wildcard and a trailing `$` as an anchor, and a canonical prefix may
 * hold a literal `*` (`/k*`; `$` is already percent-encoded by
 * `normalizeBase`). So the prefix is written as literal pattern text, `*` as
 * `%2A`, which RFC 9309 matches against the literal star. Left as written,
 * `Allow: /k*` would also allow `/keep-private/` under a host's `Disallow: /`.
 */
export function renderRobots({ site, preamble = [] }: { site: PublishingSite; preamble?: string[] }): Response {
  const root = rootOf(site);
  const body = [
    ...preamble.flatMap((entry) => entry.split(/\r\n|\r|\n/).map((line) => (line ? `# ${line}` : '#'))),
    '',
    /*
     * One group, and every crawler gets it. A named `User-agent` group would
     * stop inheriting whatever is added to `*` afterwards — robots.txt hands a
     * crawler only the most specific group that matches it — so a future rule
     * would silently fail to apply to exactly the crawlers somebody had taken
     * the trouble to name. One group cannot drift from itself.
     */
    'User-agent: *',
    `Allow: ${robotsLiteral(prefixed('/', root))}`,
    '',
    `Sitemap: ${urlOf('/sitemap-index.xml', root).href}`,
    '',
  ].join('\n');

  return textResponse(body);
}

/**
 * The full-content feed.
 *
 * The feed carries the whole post, not an excerpt. A feed of teasers is a
 * mailing list for clicks; a publication whose premise is that the writing is
 * the point owes a subscriber the writing.
 *
 * Three things make that harder than serialising `body`:
 *
 *   1. **`.mdx` cannot be parsed as Markdown.** Reading a collection entry's
 *      body does not process components or JSX, so a post with a diagram would
 *      syndicate with `<Diagram svg={…} />` in it as literal text. Every post is
 *      therefore *rendered* — by `renderBody`, the route's closure over its own
 *      Container, since running a project's components is a project capability
 *      and the engine has no framework runtime.
 *   2. **Relative URLs mean nothing elsewhere.** A feed item is read on someone
 *      else's origin, so `/posts/x/` and `/_astro/y.webp` have to become
 *      absolute before they leave.
 *   3. **Feed readers render into their own page.** The markup is sanitised down
 *      to an allow-list, so a post can never carry script or styling into a
 *      reader's application.
 */
export async function renderFeed({
  posts,
  site,
  registry,
  sanitiserExtension,
  renderBody,
}: {
  posts: PublishedCollection;
  site: PublishingSite;
  registry: ComponentRegistry;
  sanitiserExtension?: FeedSanitiserExtension;
  /**
   * One post, rendered the way the project renders it, with no client
   * JavaScript. The route closes over the Container it created; the engine only
   * ever sees the HTML that comes back.
   *
   * This is the one thing a project supplies, and it supplies *input*, not
   * safety: whatever comes back is sanitised here. The sanitiser is deliberately
   * **not** an input — a boundary a consumer can replace is not a boundary, and
   * the only sanctioned way to widen it is the validated `sanitiserExtension`
   * below.
   */
  renderBody: (post: PublishedPost) => Promise<string> | string;
}): Promise<Response> {
  const root = rootOf(site);

  const items = [];
  for (const post of posts) {
    /*
     * The path a reader requests, prefix included. The feed library resolves
     * it against the prefixed home below, and the sanitiser resolves the post's
     * own relative URLs against it.
     */
    const link = prefixed(`/posts/${post.id}/`, root);
    /*
     * The project's render, with any component the registry gives an
     * `htmlFallback` replaced by what that fallback says a feed should carry.
     *
     * **This substituted markup is the inventory of what must survive**, and
     * one rule decides both phases: a component that a fallback replaced is
     * accounted for by its replacement, and a component *inside* a replaced
     * region is gone on purpose — it was part of what the fallback said to
     * replace. Taking the inventory from the pre-substitution render instead
     * made the two phases disagree, demanding a nested component that the outer
     * fallback had deliberately discarded. What stops a fallback erasing its own
     * component is not the inventory's source but `withHtmlFallbacks`, which
     * refuses a replacement that does not carry the marker it replaced.
     */
    const rendered = withHtmlFallbacks(await renderBody(post), registry);

    let content: string;
    try {
      /*
       * The policy is built per post because absolutising happens inside it, and
       * relative URLs in a post mean what they mean *from that post* — from its
       * prefixed URL, exactly as a browser on the page resolves them. A
       * document-relative `../other/` stays under the prefix; a site-root
       * `/x/` is taken as written, which is why content written for a prefixed
       * site writes the prefix into a site-root link (see "Relative and
       * prefixed links" in `docs/SPECS.md`).
       */
      content = sanitizeHtml(rendered, feedSanitiserPolicy(sanitiserExtension, new URL(link, root.origin)));
    } catch (err) {
      // The value guard inside the policy cannot know which post it is reading.
      throw new Error(`posts/${post.id}: ${(err as Error).message.replace(/^feed item: /, '')}`);
    }

    assertComponentsSurvived({ rendered, sanitised: content, slug: post.id, registry });
    // Every URL is absolute by now, so this judges the request a reader would
    // actually make rather than the text an author wrote. The rule compares
    // origins, not prefixes: a fetch elsewhere on this origin is no third party.
    assertSameOriginFetches(content, root.origin, post.id);

    items.push({
      title: post.title,
      description: post.description,
      pubDate: post.pubDate,
      link,
      content,
      categories: post.tags,
    });
  }

  return rss({
    title: site.title,
    description: site.description,
    // The prefixed home: the channel `<link>`, and what each item's `link`
    // resolves against.
    site: urlOf('/', root),
    items,
    /*
     * `<copyright>` carries the grant. This feed ships whole posts, so an item is
     * often the last copy of the writing a reader ever sees — and a feed reader
     * shows nothing about the page it came from. Without this the most complete
     * surface is the one that never states its terms.
     */
    customData:
      `<language>${xmlText(site.lang)}</language>` +
      `<copyright>Content licensed ${xmlText(site.contentLicense.name)} — ${xmlText(site.contentLicense.url)}</copyright>`,
  });
}

// ---------------------------------------------------------------------------
// Undated documents
//
// Everything above is unchanged in signature and in bytes: `renderLlmsIndex`,
// `renderLlmsFull`, `renderFeed`, `renderRobots` and `renderSource` emit exactly
// what they emitted before. What follows are the machine surfaces for the
// document catalog of "Documents and the publication catalog" — guides, manual
// chapters, examples — which have consumer-resolved URLs, consumer order, and no
// publication date. See "Document discovery and machine surfaces" in
// `docs/SPECS.md`, and `docs/reference/document-surfaces.md`.
//
// A site with both a document catalog and a post collection still has one
// `/llms.txt` and one `/llms-full.txt`. The document renderers take the posts as
// an optional input and compose them by one fixed rule, stated in SPECS.md:
// documents first, in catalog order; then posts, in the caller's (newest-first)
// order, with exactly the lines the post-only renderers emit for them.
//
// The feed stays dated-post-only, and is deliberately not extended here.
// ---------------------------------------------------------------------------

/** What the document `llms*.txt` renderers read. */
export type DocumentSurfaceInput<D extends PublishedDocument = PublishedDocument> = {
  /** The admitted catalog. Each renderer takes its published view for itself, so drafts never appear. */
  catalog: DocumentCatalog<D>;
  /** The site. Its origin must be the catalog's origin, and its `base` the catalog's `base`. */
  site: PublishingSite;
  /**
   * A site's dated posts, when it has both. Composed after every document, in
   * the order given (newest first, as for the post-only renderers). Drafts are
   * dropped here too. Omit it, or pass `[]`, for a project site with no posts.
   */
  posts?: PublishedCollection;
  /**
   * The heading each collection is listed under, in the publication's own
   * words — `{ manual: 'Manual' }`. A collection with no entry is headed by its
   * name. A key that names no catalog collection, or a blank title, is refused.
   */
  collectionTitles?: Readonly<Record<string, string>>;
};

/** Check the shared inputs once, and return what both renderers need. */
function documentSurface<D extends PublishedDocument>(input: DocumentSurfaceInput<D>, surface: string) {
  const { catalog, site } = input;
  let root: SiteRoot;
  try {
    root = rootOf(site);
  } catch (err) {
    throw new Error(`${surface}: site ${(err as Error).message}`);
  }
  if (root.origin.origin !== catalog.origin) {
    throw new Error(
      `${surface}: site ${JSON.stringify(site.site)} is not the catalog's origin ${catalog.origin}, ` +
        'so its URLs would point at two sites',
    );
  }
  /*
   * The same rule for the prefix. Compared canonically, so `/my-site/` agrees
   * with a catalog built from `/my-site`; an absent `base` is the root, `/`.
   */
  if (root.base !== catalog.base) {
    throw new Error(
      `${surface}: site base ${JSON.stringify(site.base ?? '/')} is not the catalog's base ${JSON.stringify(catalog.base)}, ` +
        'so its URLs would point at two prefixes',
    );
  }

  const names = new Set(catalog.collections.map((c) => c.collection));
  const titles = input.collectionTitles ?? {};
  for (const [name, title] of Object.entries(titles)) {
    if (!names.has(name)) throw new Error(`${surface}: collectionTitles names "${name}", which is not a catalog collection`);
    if (typeof title !== 'string' || title.trim() === '') {
      throw new Error(`${surface}: collectionTitles["${name}"] cannot be blank`);
    }
  }
  const titleOf = (collection: string): string => oneLine(Object.hasOwn(titles, collection) ? titles[collection] : collection);

  // Independently of whoever built the catalog or the post list: a draft is not
  // published on this surface.
  const documents = publishedDocuments(catalog);
  const posts = (input.posts ?? []).filter((post) => post.draft !== true);

  /*
   * One URL, one entry. Within the catalog this is already an admission
   * invariant; across documents and posts it holds only if the consumer passed
   * its post paths as `reservedPaths`. A surface cannot know whether it did, so
   * it checks the URLs it is about to publish, by the catalog's collision key,
   * and refuses rather than silently dropping one of the two.
   */
  const claimed = new Map<string, string>();
  const claim = (path: string, owner: string) => {
    let key: string;
    try {
      ({ key } = normalizePublicationPath(path, catalog.origin));
    } catch (err) {
      throw new Error(`${surface}: ${owner}: ${(err as Error).message}`);
    }
    const previous = claimed.get(key);
    if (previous !== undefined) {
      throw new Error(`${surface}: ${owner} ("${path}") and ${previous} would be listed at one URL`);
    }
    claimed.set(key, `${owner} ("${path}")`);
  };
  for (const entry of documents) {
    const owner = `${entry.document.collection}/${entry.document.id}`;
    claim(entry.path, owner);
    if (entry.source) claim(entry.source.path, `${owner} source`);
  }
  for (const post of posts) {
    claim(`/posts/${post.id}/`, `posts/${post.id}`);
    claim(sourceHref(post), `posts/${post.id} source`);
  }

  // Grouped by collection, in catalog order; a collection with nothing
  // published is not listed at all.
  const groups = catalog.collections
    .map((c) => ({
      title: titleOf(c.collection),
      entries: documents.filter((entry) => entry.document.collection === c.collection),
    }))
    .filter((group) => group.entries.length > 0);

  return { root, groups, posts };
}

/** A resource's absolute URL: a local file under this site's prefix, or the external link as admitted. */
const resourceUrl = (resource: StaticResource, root: SiteRoot): string =>
  resource.kind === 'local' ? urlOf(resource.path, root).href : resource.url;

/** A resource as a link — never its bytes. */
const resourceLink = (resource: StaticResource, root: SiteRoot): string =>
  `[${linkText(resource.title ?? resource.id)}](${linkDestination(resourceUrl(resource, root))}) — ${oneLine(resource.mediaType)}`;

/** The licence lines, identical on every text surface. */
const licenceLines = (site: PublishingSite): string[] => [
  `Content is licensed ${site.contentLicense.name} — ${site.contentLicense.url}`,
  ...site.contentLicense.summary,
];

/**
 * `/llms.txt` for a site with a document catalog — the index, for a machine.
 *
 * Every published document, under its collection's heading, in catalog order,
 * at the URL the consumer resolved, with its authored summary. Beneath each
 * entry, indented:
 *
 * - `Source:` — only for a document the consumer granted a raw-source
 *   capability, at exactly that endpoint. No source URL is ever implied by a
 *   rule, because there is none: raw-source publication is per document.
 * - `Resource:` — each resource the document references, as a link with its
 *   media type. Resources are listed here and only here; nothing is fetched.
 *
 * With `posts`, a `## Posts` section follows the documents, with the lines
 * `renderLlmsIndex` emits for them and its raw-source rule, scoped to posts.
 */
export function renderDocumentLlmsIndex<D extends PublishedDocument>(input: DocumentSurfaceInput<D>): Response {
  const { site } = input;
  const { root, groups, posts } = documentSurface(input, 'llms.txt');
  const full = urlOf('/llms-full.txt', root).href;

  const body = [
    `# ${site.title}`,
    '',
    `> ${oneLine(site.description)}`,
    '',
    "Every published document is listed at its own URL, in the site's reading order.",
    'A document whose Markdown source is published names it on a `Source:` line;',
    'a document without that line has no published source. Resources are linked,',
    'never included.',
    ...(posts.length > 0
      ? [
          "Every post's Markdown source is published at its own path with `.md` or `.mdx`",
          'in place of the trailing slash.',
        ]
      : []),
    `${full} is every document${posts.length > 0 ? ' and post' : ''} in full, in one file.`,
    '',
    ...licenceLines(site),
    '',
    ...groups.flatMap(({ title, entries }) => [
      `## ${title}`,
      '',
      ...entries.flatMap((entry) => [
        `- [${linkText(entry.document.title)}](${linkDestination(urlOf(entry.path, root).href)}): ` +
          oneLine(entry.document.description),
        ...(entry.source ? [`  - Source: ${urlOf(entry.source.path, root).href}`] : []),
        ...entry.resources.map((resource) => `  - Resource: ${resourceLink(resource, root)}`),
      ]),
      '',
    ]),
    ...(posts.length > 0 ? ['## Posts', '', ...posts.map((post) => postIndexLine(post, root)), ''] : []),
  ].join('\n');

  return textResponse(body);
}

/** One document, in full, as a section of a full-text file. */
function documentFullSection<D extends PublishedDocument>(
  entry: CatalogDocument<D>,
  collectionTitle: string,
  root: SiteRoot,
  registry: ComponentRegistry,
): string {
  const { document } = entry;
  const body = plainMarkdown(document.body, {
    where: `${document.collection}/${document.id}${document.sourceFormat}`,
    mdx: document.sourceFormat === '.mdx',
    registry,
  });

  return [
    '---',
    '',
    `# ${oneLine(document.title)}`,
    '',
    `Collection: ${collectionTitle}`,
    // The author's own date, when there is one. Never a publication date.
    ...(document.updatedDate ? [`Updated: ${isoDate(document.updatedDate)}`] : []),
    `URL: ${urlOf(entry.path, root).href}`,
    ...(entry.source ? [`Source: ${urlOf(entry.source.path, root).href}`] : []),
    // Links, never contents: a resource's bytes are not text this file carries.
    ...entry.resources.map((resource) => `Resource: ${resourceLink(resource, root)}`),
    '',
    body.trim(),
    '',
  ].join('\n');
}

/**
 * `/llms-full.txt` for a site with a document catalog — every published
 * document, in full, in catalog order.
 *
 * Each body is the Markdown, with `.mdx` flattened through the consumer's
 * component registry by `plainMarkdown` — which refuses an unregistered
 * component, an empty fallback, or a fallback whose text did not survive,
 * rather than dropping what the component meant. A resource is named by its
 * link, never fetched or bundled. With `posts`, every post follows the
 * documents, exactly as `renderLlmsFull` emits it.
 */
export function renderDocumentLlmsFull<D extends PublishedDocument>(
  input: DocumentSurfaceInput<D> & { registry: ComponentRegistry },
): Response {
  const { site, registry } = input;
  const { root, groups, posts } = documentSurface(input, 'llms-full.txt');

  const text = [
    `# ${site.title}`,
    '',
    `> ${oneLine(site.description)}`,
    '',
    "Every published document in full, in the site's reading order" +
      (posts.length > 0 ? ', then every published post, newest first' : '') +
      `. The index is at ${urlOf('/llms.txt', root).href}.`,
    'Resources are linked, never included.',
    '',
    ...licenceLines(site),
    '',
    ...groups.flatMap(({ title, entries }) =>
      entries.map((entry) => documentFullSection(entry, title, root, registry)),
    ),
    ...posts.map((post) => postFullSection(post, root, registry)),
  ].join('\n');

  return textResponse(text);
}

/**
 * One document's raw source, at the endpoint the consumer declared.
 *
 * The bytes are the ones the consumer granted in the catalog, verbatim, served
 * through `renderSource`. The catalog has already proved the endpoint's
 * extension is the document's `sourceFormat`, so the URL tells the truth about
 * the bytes. A document with no granted source throws (`documentSource`), and so
 * does a draft: a draft's source is not published.
 */
export function renderDocumentSource<D extends PublishedDocument>(entry: CatalogDocument<D>): Response {
  if (entry.document.draft === true) {
    throw new Error(
      `${entry.document.collection}/${entry.document.id}: is a draft, so its source is not published`,
    );
  }
  return renderSource(documentSource(entry).body);
}
