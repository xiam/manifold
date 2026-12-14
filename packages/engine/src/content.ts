/**
 * The **content** division of the reusable publishing engine.
 *
 * Owns the normalized publishing model and policy: the content-collection schema
 * invariants, the two source formats and how a post's format is identified, the
 * draft/placeholder eligibility rules, and the newest-first ordering guarantee.
 * See "Published content" in `docs/SPECS.md`.
 *
 * Beside the post model, and without changing it, it owns the undated document
 * model and the publication catalog: consumer-resolved paths, collision keys,
 * static resources, and the raw-source capability. See "Documents and the
 * publication catalog" in `docs/SPECS.md`.
 *
 * This module is deliberately I/O-free: it identifies a post's source and where
 * it is served, but the verbatim disk read and the HTTP `Response` are route-edge
 * concerns the composition root owns. So the only coupling here is to the Astro
 * framework the engine publishes for — `astro/zod` for the schema and Astro's
 * `ImageMetadata` for a resolved hero — never to a project template, editorial
 * file, or deployment config.
 */

import { z } from 'astro/zod';

/** A resolved, build-pipeline image asset — Astro's own metadata, carrying dimensions. */
export type ImageAsset = import('astro').ImageMetadata;

/** The two source formats the collection publishes. `.mdx` only when a post needs a component. */
export type SourceExtension = '.md' | '.mdx';

/**
 * The normalized post the contract defines (docs/SPECS.md): the
 * frontmatter fields plus the identity and source a route or machine surface
 * reads. It is the model the *rendering and syndication surfaces* consume —
 * the seam that owns `render()`, which still keeps the
 * project's Astro `CollectionEntry`. Content's own contract here is the schema
 * (`postSchema`), the publication policy (`publishedOnly` / `newestFirst` /
 * `isPublishedPlaceholder`, which read an admitted entry directly), and
 * source-format identification. Newest-first ordering is a guarantee the engine
 * gives; the draft filter is applied per surface; `placeholder` is a release-gate
 * signal, not a filter.
 */
export type PublishedPost = {
  /** Slug from the file path; may include subdirectories. */
  id: string;
  /** Absolute-or-project path to the source file, for verbatim publication. */
  filePath: string;
  /** The extension as a claim about the bytes served. */
  sourceFormat: SourceExtension;
  /** Raw Markdown/MDX body, bytes preserved. */
  body: string;
  title: string;
  description: string;
  pubDate: Date;
  updatedDate?: Date;
  tags: string[];
  draft: boolean;
  placeholder: boolean;
  heroImage?: ImageAsset;
  heroAlt?: string;
};

export type PublishedCollection = PublishedPost[];

/**
 * The half of the model a post declares in its own frontmatter — everything the
 * schema validates, which is everything except the four fields derived from the
 * entry and its source file.
 */
export type PostFrontmatter = Omit<PublishedPost, (typeof DERIVED_FIELDS)[number]>;

/**
 * A collection entry, described structurally rather than imported.
 *
 * Astro's `CollectionEntry<'posts'>` lives in `astro:content`, a virtual module
 * that exists only inside a project's build — the engine's own tests run in
 * plain Node, so importing it would make the engine unloadable outside Astro.
 * The shape below is the subset `normalizePost` reads, and a real
 * `CollectionEntry<'posts'>` satisfies it structurally; `filePath` and `body`
 * are optional here because Astro's own type declares them so.
 *
 * `data` is the *minimum*: a project may extend the schema with its own
 * frontmatter, and `normalizePost` carries those fields through — see the
 * extension boundary below.
 */
export type PostEntry = {
  id: string;
  filePath?: string;
  body?: string;
  data: PostFrontmatter;
};

/**
 * The four fields the engine derives rather than reads: `id` and `filePath` from
 * the entry, `sourceFormat` from the file's extension, `body` from the file's
 * bytes. Frontmatter may not declare any of them.
 */
const DERIVED_FIELDS = ['id', 'filePath', 'sourceFormat', 'body'] as const;

/**
 * Flatten an admitted collection entry into the normalized `PublishedPost`.
 *
 * This is the seam that keeps a project's templates off the framework's model.
 * A `CollectionEntry` is Astro's shape — nested `data`, a `render()` the
 * templates must not need — and a template written against it is a template only
 * Astro can drive. The composition root normalizes once at the route edge and
 * passes the flat post down; from there a layout or a card needs nothing but
 * this model, which is what makes it replaceable.
 *
 * The route itself keeps the entry, because Astro's `render(entry)` is what
 * yields the page body. That is composition-root glue and may know Astro; the
 * templates below it may not.
 *
 * **The extension boundary.** A project may add its own frontmatter, and those
 * fields travel through to the flat post — the return type is the model
 * *intersected with* whatever else this entry's `data` carries, so the project's
 * own templates type-check against them. What a project may not do is declare
 * one of the four `DERIVED_FIELDS`: `id`, `filePath`, `sourceFormat`, and `body`
 * are read off the entry and its source file, and a frontmatter field of the
 * same name is a second, disagreeing answer to a question the file already
 * settles — `body: "…"` in the frontmatter would replace the post's actual
 * source. So a collision throws and names the field rather than resolving
 * silently in either direction: the engine cannot know which one the author
 * meant, and guessing serves the wrong bytes.
 *
 * Throws too when the entry has no `filePath`, through the same
 * `requireFilePath` the source surfaces use: a post whose source cannot be
 * published verbatim is not a publishable post on this contract, and
 * `PublishedPost.filePath` is not optional. An absent `body` normalizes to the
 * empty string rather than throwing — an entry can legitimately carry no body,
 * and the machine surfaces that consume it already treat the two the same.
 */
export function normalizePost<E extends PostEntry>(
  entry: E,
): PublishedPost & Omit<E['data'], keyof PublishedPost> {
  for (const field of DERIVED_FIELDS) {
    if (Object.hasOwn(entry.data, field)) {
      throw new Error(
        `posts/${entry.id}: frontmatter declares "${field}", which the published model derives from the ` +
          'entry and its source file. The two would be free to disagree, so the engine refuses the ' +
          'ambiguity rather than picking a winner — rename the frontmatter field.',
      );
    }
  }
  return {
    // The project's frontmatter first and the derived fields after it. The guard
    // above already refuses a collision, so the order decides nothing today; it
    // is here so that a collision which ever slipped past the guard still could
    // not displace the values read from the file itself.
    ...entry.data,
    id: entry.id,
    filePath: requireFilePath(entry),
    sourceFormat: sourceExtension(entry),
    body: entry.body ?? '',
    // The spread's type is `E['data'] & {the four derived fields}`, which is the
    // same object as the declared return but not a shape the checker can prove
    // equal through a generic parameter.
  } as PublishedPost & Omit<E['data'], keyof PublishedPost>;
}

/**
 * The content-collection schema, as a builder the project's `content.config.ts`
 * calls with Astro's `image()` helper (only available inside the collection
 * schema callback). The engine owns the invariants — `title`/`description`
 * non-blank, `heroAlt` required whenever `heroImage` is set, `draft`/`placeholder`
 * declared booleans defaulting to `false`; the project owns the loader (which
 * directory, which glob) and may add its own frontmatter fields.
 */
export const postSchema = ({ image }: { image: () => z.ZodType<ImageAsset> }) =>
  z
    .object({
      title: z.string().trim().min(1, 'title cannot be blank'),
      // Non-blank at admission: an empty description agrees with an empty
      // `og:description` perfectly while telling a reader and a machine nothing.
      description: z.string().trim().min(1, 'description cannot be blank'),
      pubDate: z.coerce.date(),
      updatedDate: z.coerce.date().optional(),
      tags: z.array(z.string()).default([]),
      draft: z.boolean().default(false),
      // The launch gate: `placeholder: true` marks scaffolding the author does
      // not yet stand behind. Declared, never guessed from the prose; the release
      // gate fails when a *published* placeholder would reach production.
      placeholder: z.boolean().default(false),
      heroImage: image().optional(),
      heroAlt: z.string().optional(),
    })
    // `alt` is required on every image. Defaulting a missing `heroAlt` to `""`
    // would silently mark the hero decorative — a different and wrong claim.
    .refine((data) => !data.heroImage || Boolean(data.heroAlt), {
      message: 'heroAlt is required whenever heroImage is set',
      path: ['heroAlt'],
    });

/**
 * The post identity a source surface needs, without pulling in the whole post.
 * `filePath` is optional here because an admitted collection entry may lack one;
 * `sourceExtension` throws at runtime when it does, so a caller cannot silently
 * publish a post with no source.
 */
type SourceRef = { id: string; filePath?: string };

/**
 * The source path, or the one error that says why there is none. Stated once so
 * `sourceExtension` and `normalizePost` cannot come to disagree about what an
 * entry without a source is.
 */
function requireFilePath(post: SourceRef): string {
  if (post.filePath == null) {
    throw new Error(`posts/${post.id}: has no filePath, so its source cannot be published verbatim.`);
  }
  return post.filePath;
}

/**
 * Which of the two formats a post is, taken from the file rather than guessed.
 * `.mdx` is not portable Markdown, so the extension is a real claim to a consumer
 * fetching the source; serving both under one extension would mislead it.
 */
export function sourceExtension(post: SourceRef): SourceExtension {
  const path = requireFilePath(post);
  if (path.endsWith('.mdx')) return '.mdx';
  if (path.endsWith('.md')) return '.md';
  throw new Error(`posts/${post.id}: unexpected source file "${path}" — only .md and .mdx are published.`);
}

/** Where a post's verbatim source is served. */
export const sourceHref = (post: SourceRef): string => `/posts/${post.id}${sourceExtension(post)}`;

/**
 * Every generated surface excludes `draft: true` independently — the filter is
 * duplicated on purpose across surfaces, not centralized, so no single omission
 * can leak a draft onto one surface. This is the *one definition* of that filter,
 * which each surface applies for itself. Reads `data.draft` off the admitted
 * post, so it filters the project's collection entries directly.
 */
export const publishedOnly = <T extends { data: { draft?: boolean } }>(posts: readonly T[]): T[] =>
  posts.filter((post) => post.data.draft !== true);

/**
 * A *published* placeholder — `placeholder: true` without `draft: true` — is what
 * the release gate rejects. It is a validation signal, not a per-surface filter.
 */
export const isPublishedPlaceholder = (post: { data: { draft?: boolean; placeholder?: boolean } }): boolean =>
  post.data.placeholder === true && post.data.draft !== true;

/**
 * Newest first, by `pubDate` descending — the order the index, feed, and both
 * `llms*.txt` emit today, which is observable bytes the migration-equivalence
 * contract holds fixed. Returns a new array; the input is not mutated.
 */
export const newestFirst = <T extends { data: { pubDate: Date } }>(posts: readonly T[]): T[] =>
  [...posts].sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());

// ---------------------------------------------------------------------------
// Documents and the publication catalog.
//
// Everything above is the post model, and it is unchanged: a post is dated,
// lives at `/posts/<id>/`, and is ordered newest first. What follows is a second,
// additive model for writing that is none of those things — an evergreen guide,
// a manual chapter, an example. A document has no publication date, the consumer
// decides its URL, and its order is the order the consumer wrote down. See
// "Documents and the publication catalog" in `docs/SPECS.md`, and the API
// reference in `docs/reference/documents.md`.
//
// The same I/O rule holds: nothing here reads a file, fetches a URL, or copies a
// resource. The consumer loads entries, resolves paths, and supplies source
// bytes; this module validates what it was handed and keeps it in order.
// ---------------------------------------------------------------------------

/**
 * The half of a document its own frontmatter declares — what `documentSchema`
 * validates. There is deliberately no `pubDate`: an undated document is not a
 * post with a missing date, and manifold never fabricates one.
 */
export type DocumentFrontmatter = {
  title: string;
  description: string;
  updatedDate?: Date;
  draft: boolean;
};

/**
 * A collection entry for a document, described structurally for the same reason
 * `PostEntry` is: `astro:content` exists only inside a project build. A real
 * `CollectionEntry<'guides'>` (or any loader's entry of this shape) satisfies it.
 */
export type DocumentEntry = {
  id: string;
  filePath?: string;
  body?: string;
  data: DocumentFrontmatter;
};

/**
 * The normalized document. Identity is the pair `(collection, id)`, never `id`
 * alone, so `guides/install` and `manual/install` are two documents.
 *
 * `sourceFormat` is a claim about the body's format, taken from the file's
 * extension when there is a file. It is *not* a claim that the source is
 * published: raw-source publication is a separate, explicit capability the
 * consumer grants in the catalog (`DocumentCatalogInput.resolveSource`).
 */
export type PublishedDocument = {
  /** The consumer's collection name — part of the identity. */
  collection: string;
  /** Stable within its collection; may include subdirectories. */
  id: string;
  /** The source file the entry came from, when the loader knows one. Informational. */
  filePath?: string;
  sourceFormat: SourceExtension;
  /** Raw Markdown/MDX body, bytes preserved. */
  body: string;
  title: string;
  description: string;
  updatedDate?: Date;
  draft: boolean;
};

/** A document's identity: the pair, never the id alone. */
export type DocumentIdentity = { collection: string; id: string };

/**
 * The fields `normalizeDocument` derives rather than reads. A consumer extension
 * field may not use any of these names — the same rule, for the same reason, as
 * the post model's `DERIVED_FIELDS`.
 */
export const DOCUMENT_RESERVED_FIELDS = ['collection', 'id', 'filePath', 'sourceFormat', 'body'] as const;

/**
 * The frontmatter schema for a document collection. Called with no arguments; a
 * consumer adds its own fields with `.extend({ … })` and must not add one named in
 * `DOCUMENT_RESERVED_FIELDS` (`normalizeDocument` refuses it by name).
 */
export const documentSchema = () =>
  z.object({
    title: z.string().trim().min(1, 'title cannot be blank'),
    description: z.string().trim().min(1, 'description cannot be blank'),
    updatedDate: z.coerce.date().optional(),
    draft: z.boolean().default(false),
  });

/** A collection name: one path-free token, so `(collection, id)` cannot be spelled two ways. */
const COLLECTION_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function collectionProblem(collection: unknown): string | undefined {
  if (typeof collection !== 'string' || !COLLECTION_NAME.test(collection)) {
    return (
      `collection name ${JSON.stringify(collection)} is not a single token ` +
      '(letters, digits, ".", "_", "-"; starting with a letter or digit)'
    );
  }
  return undefined;
}

const isBlank = (value: unknown): boolean => typeof value !== 'string' || value.trim() === '';

/** The extension a file path claims, or undefined when it claims neither format. */
const extensionOf = (path: string): SourceExtension | undefined =>
  path.endsWith('.mdx') ? '.mdx' : path.endsWith('.md') ? '.md' : undefined;

/**
 * Flatten a document entry into a `PublishedDocument`, carrying the consumer's
 * extension fields through.
 *
 * Unlike `normalizePost`, a document does not require a `filePath`: an entry from
 * a non-file loader is still a document that renders as HTML. Its `sourceFormat`
 * then has to be stated (`options.sourceFormat`), because it cannot be read off a
 * file. When both are present they must agree.
 *
 * The frontmatter invariants are re-checked here, not only in `documentSchema`,
 * because a document can be built in code (an example's generated entry) without
 * passing through a collection schema; the catalog is still its admission gate.
 *
 * Throws, naming the document, on: an invalid collection name, a blank id, a
 * reserved extension field, a blank title or description, a non-boolean draft,
 * an invalid updatedDate, a file that is neither `.md` nor `.mdx`, a missing
 * source format, or a stated format that disagrees with the file.
 */
export function normalizeDocument<E extends DocumentEntry>(
  collection: string,
  entry: E,
  options: { sourceFormat?: SourceExtension } = {},
): PublishedDocument & Omit<E['data'], keyof PublishedDocument> {
  const where = `${String(collection)}/${String(entry.id)}`;
  const fail = (why: string): never => {
    throw new Error(`${where}: ${why}`);
  };

  const badCollection = collectionProblem(collection);
  if (badCollection) fail(badCollection);
  if (isBlank(entry.id) || entry.id !== entry.id.trim()) {
    fail('id must be a non-blank string without surrounding whitespace');
  }
  for (const field of DOCUMENT_RESERVED_FIELDS) {
    if (Object.hasOwn(entry.data, field)) {
      fail(
        `frontmatter declares "${field}", which the document model derives from the entry, its ` +
          'collection, and its source file. Rename the consumer field.',
      );
    }
  }
  if (isBlank(entry.data.title)) fail('title cannot be blank');
  if (isBlank(entry.data.description)) fail('description cannot be blank');
  if (typeof entry.data.draft !== 'boolean') fail('draft must be a declared boolean');
  if (
    entry.data.updatedDate !== undefined &&
    !(entry.data.updatedDate instanceof Date && !Number.isNaN(entry.data.updatedDate.valueOf()))
  ) {
    fail('updatedDate, when present, must be a valid Date');
  }

  let sourceFormat = options.sourceFormat;
  if (sourceFormat !== undefined && sourceFormat !== '.md' && sourceFormat !== '.mdx') {
    fail(`sourceFormat ${JSON.stringify(sourceFormat)} is neither ".md" nor ".mdx"`);
  }
  if (entry.filePath != null) {
    const fromFile = extensionOf(entry.filePath);
    if (!fromFile) fail(`unexpected source file "${entry.filePath}" — only .md and .mdx are documents`);
    if (sourceFormat !== undefined && sourceFormat !== fromFile) {
      fail(`sourceFormat "${sourceFormat}" disagrees with its file "${entry.filePath}"`);
    }
    sourceFormat = fromFile;
  }
  if (sourceFormat === undefined) {
    fail('has no filePath and no stated sourceFormat, so its format would be a guess');
  }

  return {
    ...entry.data,
    collection,
    id: entry.id,
    ...(entry.filePath != null ? { filePath: entry.filePath } : {}),
    sourceFormat,
    body: entry.body ?? '',
  } as PublishedDocument & Omit<E['data'], keyof PublishedDocument>;
}

// --- Publication paths -----------------------------------------------------

/**
 * A validated site-root-relative path, in the two spellings the catalog uses.
 *
 * - `path` is what a page links to: the caller's path with each segment
 *   percent-decoded and re-encoded one canonical way, its trailing slash (or
 *   lack of one) kept as the caller wrote it.
 * - `key` is what collisions are compared by: the decoded path, Unicode
 *   NFC-normalized, lower-cased, with any trailing slash removed. Two paths with
 *   the same key would write the same file, or two files a case-insensitive
 *   build machine cannot tell apart, so the catalog refuses the pair.
 */
export type PublicationPath = { path: string; key: string };

/**
 * The site origin, validated as a bare origin. A site served under a path
 * prefix keeps `site` bare and states the prefix in `base` (see `normalizeBase`).
 */
function bareOrigin(site: string): URL {
  let url: URL;
  try {
    url = new URL(site);
  } catch {
    throw new Error(`site ${JSON.stringify(site)} is not an absolute URL`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`site ${JSON.stringify(site)} is not an http(s) origin`);
  }
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    const hint =
      url.pathname !== '/'
        ? ` A site served under a path prefix states the prefix in \`base\` (here ${JSON.stringify(url.pathname)}) ` +
          'and keeps `site` the bare origin.'
        : '';
    throw new Error(`site ${JSON.stringify(site)} is not a bare origin.${hint}`);
  }
  return url;
}

/** The canonical form of a publishable path, or the one problem that makes it unpublishable. */
function checkPath(raw: unknown, origin: URL): { problem: string } | PublicationPath {
  if (typeof raw !== 'string') return { problem: `path ${JSON.stringify(raw)} is not a string` };
  const shown = JSON.stringify(raw);
  if (!raw.startsWith('/')) return { problem: `path ${shown} is not site-root-relative (it must start with "/")` };
  if (raw.startsWith('//')) return { problem: `path ${shown} is protocol-relative and would leave the site` };
  if (raw.includes('?') || raw.includes('#')) {
    return { problem: `path ${shown} carries a query or fragment; a publication path names a file` };
  }
  // Any Unicode whitespace (\s), any control character (\p{Cc}), or a backslash.
  // The same policy applies to each decoded segment below, so an escape cannot
  // smuggle in what the literal form is refused for.
  if (/[\s\p{Cc}\\]/u.test(raw)) {
    return { problem: `path ${shown} contains whitespace, a control character, or a backslash` };
  }
  const trailing = raw.length > 1 && raw.endsWith('/');
  const inner = raw.slice(1, trailing ? -1 : undefined);
  const segments = inner === '' ? [] : inner.split('/');
  const decoded: string[] = [];
  for (const segment of segments) {
    if (segment === '') return { problem: `path ${shown} has an empty segment` };
    let text: string;
    try {
      text = decodeURIComponent(segment);
    } catch {
      return { problem: `path ${shown} has a malformed percent-escape` };
    }
    if (text === '.' || text === '..') return { problem: `path ${shown} has a dot segment` };
    if (/[/\\?#\s\p{Cc}]/u.test(text)) {
      return { problem: `path ${shown} percent-encodes a separator, query, fragment, whitespace, or control character` };
    }
    decoded.push(text);
  }
  let path: string;
  try {
    path = '/' + decoded.map(encodeURIComponent).join('/') + (trailing ? '/' : '');
  } catch {
    // encodeURIComponent throws on a lone surrogate, which no file name can hold.
    return { problem: `path ${shown} is not well-formed Unicode` };
  }
  // Belt and braces: the canonical spelling must still resolve onto this origin,
  // to this very path, so no parser difference can move it elsewhere.
  const resolved = new URL(path, origin);
  if (resolved.origin !== origin.origin || resolved.pathname !== path) {
    return { problem: `path ${shown} does not resolve to itself on ${origin.origin}` };
  }
  const key = ('/' + decoded.join('/')).normalize('NFC').toLowerCase();
  return { path, key };
}

/**
 * Validate one site-root-relative path against a domain-root site origin and
 * return its canonical spelling and collision key. Throws, naming the path, when
 * it is not site-root-relative, is protocol-relative, carries a query or
 * fragment, contains Unicode whitespace, a control character or a backslash
 * (literal or percent-encoded), has an empty or dot segment (literal or
 * percent-encoded), percent-encodes a separator, or would
 * resolve anywhere but the site's own origin. Throws too when `site` is not a
 * bare http(s) origin. The path is site-root-relative and prefix-free: a site
 * served under a `base` validates its paths exactly as a domain-root site does.
 */
export function normalizePublicationPath(path: string, site: string): PublicationPath {
  const checked = checkPath(path, bareOrigin(site));
  if ('problem' in checked) throw new Error(checked.problem);
  return checked;
}

// --- The site prefix -------------------------------------------------------

/**
 * Resolution origin for validating a prefix on its own. A prefix is a path, and
 * whether its canonical spelling resolves to itself does not depend on which
 * http(s) origin it is resolved against; the catalog checks it against the real
 * site origin all the same.
 */
const PREFIX_ORIGIN = new URL('https://prefix.invalid/');

/** The canonical prefix, or the one problem that makes it unusable. */
function checkBase(raw: unknown, origin: URL): { problem: string } | { base: string } {
  if (raw === undefined || raw === '') return { base: '/' };
  if (typeof raw !== 'string') return { problem: `base ${JSON.stringify(raw)} is not a string` };
  const shown = JSON.stringify(raw);
  if (!raw.startsWith('/')) return { problem: `base ${shown} does not start with "/"` };
  if (raw.startsWith('//')) return { problem: `base ${shown} is protocol-relative and would leave the site` };
  // A trailing slash, or a run of them, is a spelling of the same prefix.
  const trimmed = raw.replace(/\/+$/, '');
  if (trimmed === '') return { base: '/' };
  const checked = checkPath(trimmed, origin);
  // A callback, not a replacement string: `$&`, `$'` and `$$` in the input are literal text here.
  if ('problem' in checked) return { problem: checked.problem.replace(/^path /, () => `base ${shown}: path `) };
  // Astro 7.4.1 serves a prefix correctly only when its canonical spelling holds
  // no escape: an escaped `base` breaks its dynamic routes, and its image
  // pipeline escapes the `%` again or joins the prefix twice. One rule covers a
  // literal `%`, a non-ASCII segment and an escaped reserved character, because
  // the canonical spelling percent-encodes all three. Lifted, compatibly, when a
  // later Astro serves such a prefix (docs/SPECS.md, "The site prefix").
  if (checked.path.includes('%')) return { problem: percentEscapedBase(shown, checked.path) };
  return { base: checked.path };
}

/** The refusal of a prefix whose canonical spelling holds a percent-escape. */
const percentEscapedBase = (shown: string, canonical: string): string =>
  `base ${shown} holds a percent-escape (canonical form ${JSON.stringify(canonical)}); ` +
  'Astro 7.4.1 cannot serve a prefix that holds a percent-escape, because its routes do not match ' +
  'or its image URLs leave the prefix. Spell the prefix in unescaped ASCII: letters, digits, "-", ".", "_" and "~".';

/**
 * Canonicalise a site prefix, the manifold counterpart of Astro's `base`.
 *
 * Absent, `''` and `'/'` are the domain root, `'/'`. Any other prefix is
 * returned with no trailing slash: `/my-site`, `/my-site/` and `/my-site//` are
 * all `/my-site`. Each segment is spelled the way `normalizePublicationPath`
 * spells it (`/%41` is `/A`), and everything a publication path refuses is
 * refused here too, with the input named: a missing leading `/`, a
 * protocol-relative `//`, a query or fragment, whitespace, a control character
 * or a backslash (literal or percent-encoded), an empty or dot segment, a
 * percent-encoded separator, and a spelling that does not resolve to itself.
 *
 * A prefix whose canonical spelling holds a percent-escape is refused as well,
 * because Astro 7.4.1 cannot serve one: a literal `%` (`/a%25b`), a non-ASCII
 * segment (`/café`, `/caf%C3%A9`) and an escaped reserved character (`/a$b`,
 * `/a&b`). A prefix of unreserved ASCII (`A–Z a–z 0–9 - . _ ~`) and
 * `! * ' ( )` is accepted.
 */
export function normalizeBase(base?: string): string {
  const checked = checkBase(base, PREFIX_ORIGIN);
  if ('problem' in checked) throw new Error(checked.problem);
  return checked.base;
}

/**
 * Prepend a site prefix to a site-root-relative path: the boundary where a
 * prefix-free catalog path becomes the href a page links to.
 *
 * `joinBase('/my-site', '/posts/x/')` is `/my-site/posts/x/`, and
 * `joinBase('/my-site', '/')` is `/my-site/`. The root prefix contributes
 * nothing: `joinBase('/', path)` is `path`. The prefix may be given in any
 * spelling `normalizeBase` accepts, and is normalised first. The path is not
 * re-validated — it may carry a fragment, for a template's `#section` link —
 * but it must start with exactly one `/` and contain no whitespace, control
 * character or backslash. A browser reads `\` as `/` and drops tabs and
 * newlines, so `/\host` and `/<tab>/host` would otherwise resolve off the site.
 */
export function joinBase(base: string | undefined, path: string): string {
  const prefix = normalizeBase(base);
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) {
    throw new Error(`path ${JSON.stringify(path)} is not site-root-relative (it must start with exactly one "/")`);
  }
  if (/[\s\p{Cc}\\]/u.test(path)) {
    throw new Error(`path ${JSON.stringify(path)} contains whitespace, a control character, or a backslash`);
  }
  return prefix === '/' ? path : prefix + path;
}

// --- Static resources ------------------------------------------------------

/**
 * A downloadable or linked resource: identity, location and media type, and
 * nothing else — no body, no date. Manifold never ingests, fetches, or copies
 * one; the consumer puts a local file in its build and owns an external link.
 *
 * - `local` — a file this build emits at a site-root-relative `path`. It shares
 *   the site's path space, so it takes part in collision checks.
 * - `external` — an absolute `https:` URL on another origin. It is a link only:
 *   manifold never checks that it resolves, and never bundles it.
 */
export type StaticResource =
  | {
      readonly kind: 'local';
      readonly id: string;
      readonly path: string;
      readonly mediaType: string;
      readonly title?: string;
    }
  | {
      readonly kind: 'external';
      readonly id: string;
      readonly url: string;
      readonly mediaType: string;
      readonly title?: string;
    };

/** `type/subtype`, optionally with parameters — RFC 6838 token syntax, loosely. */
const MEDIA_TYPE = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*(\s*;.*)?$/;

// --- The catalog -----------------------------------------------------------

/** One collection, in the consumer's order. A manual is exactly this: an ordered collection. */
export type DocumentCollection<D extends PublishedDocument = PublishedDocument> = {
  collection: string;
  documents: readonly D[];
};

/** A raw-source capability the consumer grants: where the source is served, and its bytes. */
export type DocumentSource = { readonly path: string; readonly body: string };

/** What `buildDocumentCatalog` is given. Every decision in it is the consumer's. */
export type DocumentCatalogInput<D extends PublishedDocument = PublishedDocument> = {
  /** Absolute bare origin. The same value as `SiteConfig.site`. */
  site: string;
  /**
   * The site prefix the build is served under — the same value as Astro's
   * `base`. Absent means the domain root. Every path below stays
   * site-root-relative and prefix-free; the prefix is applied only where an
   * absolute URL or an href is produced (`joinBase`).
   */
  base?: string;
  /** Collections in the order the consumer wants them; documents in theirs. */
  collections: readonly DocumentCollection<D>[];
  /** Where a document's HTML page is served, site-root-relative. Called for drafts too. */
  resolvePath: (document: D) => string;
  /**
   * The raw-source capability, when the consumer grants one: the endpoint path
   * (whose extension must be the document's `sourceFormat`) and the verbatim
   * bytes. Return `undefined` and the document renders as HTML with no source
   * endpoint. Manifold never guesses one.
   */
  resolveSource?: (document: D) => DocumentSource | undefined;
  /** Resource ids a document references (an example's downloads). Must be admitted resources. */
  resolveResources?: (document: D) => readonly string[];
  /** Static resources, in the consumer's order. */
  resources?: readonly StaticResource[];
  /**
   * Paths something outside the catalog already serves — a post collection's
   * `/posts/<id>/` and `sourceHref(post)`, `/llms.txt`, `/rss.xml`. A catalog path
   * that collides with one (by the same key) is refused at admission.
   */
  reservedPaths?: Iterable<string>;
};

/**
 * One admitted document with everything resolved. Frozen, like every node of the
 * catalog: `document` is a shallow snapshot taken at admission, so changing the
 * caller's object afterwards changes nothing here. Values nested inside a
 * consumer extension field (an array, a `Date`) are the caller's and are not
 * frozen.
 */
export type CatalogDocument<D extends PublishedDocument = PublishedDocument> = {
  readonly document: Readonly<D>;
  /** Canonical site-root-relative page path. */
  readonly path: string;
  /** Present only when the consumer granted the raw-source capability. */
  readonly source?: DocumentSource;
  /** Referenced resources, in the order the consumer listed them. */
  readonly resources: readonly StaticResource[];
};

export type CatalogCollection<D extends PublishedDocument = PublishedDocument> = {
  readonly collection: string;
  /** Every document, drafts included, in consumer order. */
  readonly documents: readonly CatalogDocument<D>[];
};

/**
 * The admitted catalog. It holds drafts, because validators need their exact
 * paths to prove nothing was emitted for them; published views exclude them
 * (`publishedDocuments`).
 */
export type DocumentCatalog<D extends PublishedDocument = PublishedDocument> = {
  /** The site origin, e.g. `https://example.dev`. */
  readonly origin: string;
  /** The canonical site prefix (`normalizeBase`): `/` for the domain root, else e.g. `/my-site`. */
  readonly base: string;
  readonly collections: readonly CatalogCollection<D>[];
  /** Resources with `local` paths in canonical form, in consumer order. */
  readonly resources: readonly StaticResource[];
};

const identityOf = (d: DocumentIdentity): string => `${d.collection}/${d.id}`;

/**
 * Admit a set of document collections and resources into one catalog, or throw
 * one error listing every problem found.
 *
 * Refused: an invalid site (not a bare http(s) origin); a `base` that
 * `normalizeBase` refuses; a collection named twice or a document whose
 * `collection` disagrees with the collection it is listed in; a duplicate `(collection, id)`; any page,
 * source, local-resource or reserved path that fails `normalizePublicationPath`;
 * two of those with the same collision key, across collections and kinds, drafts
 * included — where a page (and a reserved path) also claims its output files
 * `<key>/index.html` and `<key>.html` (`/index.html` for the root); a source or
 * local-resource path ending in `/`; a source whose bytes are not a string or
 * whose extension is not the document's `sourceFormat`; a resource with a
 * duplicate id, a malformed media type, a blank title, or an external URL that
 * is not `https:`, carries credentials, or points at the site itself; a reference to a resource id that
 * was not admitted.
 *
 * Order is never computed: collections, documents and resources keep the order
 * they were given. Nothing is read, fetched or copied. The result is frozen at
 * every level the catalog owns, and each document is a shallow snapshot.
 */
export function buildDocumentCatalog<D extends PublishedDocument>(
  input: DocumentCatalogInput<D>,
): DocumentCatalog<D> {
  const origin = bareOrigin(input.site);
  const problems: string[] = [];
  const checkedBase = checkBase(input.base, origin);
  if ('problem' in checkedBase) problems.push(checkedBase.problem);
  const base = 'base' in checkedBase ? checkedBase.base : '/';
  /** Collision key → who claimed it first. */
  const claimed = new Map<string, string>();
  const RESERVED = 'reserved path';
  /**
   * Claim a path, and — for a page — the files a static build writes for it.
   *
   * A page URL is not the file it lands in: Astro writes `/a/` to `a/index.html`
   * under its default `directory` build format and to `a.html` under `file`, and
   * `preserve` picks one of the two by the trailing slash. A local resource at
   * `/a/index.html` and a page at `/a/` have different URL keys yet one output
   * file, and the build silently keeps the resource. So a page also claims both
   * output-file aliases (the root page claims `/index.html`), which covers all
   * three formats conservatively. A file claim — a source or a local resource —
   * is an exact file and may not end in `/`.
   */
  const claim = (raw: unknown, owner: string, kind: 'page' | 'file'): string | undefined => {
    const checked = checkPath(raw, origin);
    if ('problem' in checked) {
      problems.push(`${owner}: ${checked.problem}`);
      return undefined;
    }
    if (kind === 'file' && checked.path.endsWith('/')) {
      problems.push(`${owner}: path "${checked.path}" names a directory; a file path cannot end in "/"`);
      return undefined;
    }
    const keys: [string, string][] = [[checked.key, `path "${checked.path}"`]];
    if (kind === 'page') {
      const files = checked.key === '/' ? ['/index.html'] : [`${checked.key}/index.html`, `${checked.key}.html`];
      for (const file of files) keys.push([file, `output file "${file}" of path "${checked.path}"`]);
    }
    for (const [key, what] of keys) {
      const previous = claimed.get(key);
      if (previous === undefined) continue;
      // Reserved paths may overlap each other; they describe what is already
      // served, and two descriptions of one path are not a collision.
      if (owner === RESERVED && previous.startsWith(RESERVED)) continue;
      problems.push(`${owner}: ${what} collides with ${previous}`);
      return undefined;
    }
    for (const [key] of keys) if (!claimed.has(key)) claimed.set(key, `${owner} ("${checked.path}")`);
    return checked.path;
  };

  // A reserved path may be a page or a file; it is claimed as a page, so its
  // output-file aliases are protected too. Over-claiming costs at most a rename.
  for (const reserved of input.reservedPaths ?? []) claim(reserved, RESERVED, 'page');

  // Resources first, so documents can reference them by id.
  const resources: StaticResource[] = [];
  const resourceById = new Map<string, StaticResource>();
  for (const resource of input.resources ?? []) {
    const owner = `resource ${JSON.stringify(resource.id)}`;
    if (isBlank(resource.id)) {
      problems.push(`${owner}: id cannot be blank`);
      continue;
    }
    if (resourceById.has(resource.id)) {
      problems.push(`${owner}: duplicate resource id`);
      continue;
    }
    if (typeof resource.mediaType !== 'string' || !MEDIA_TYPE.test(resource.mediaType)) {
      problems.push(`${owner}: media type ${JSON.stringify(resource.mediaType)} is not type/subtype`);
    }
    if (resource.title !== undefined && isBlank(resource.title)) {
      problems.push(`${owner}: title, when present, cannot be blank`);
    }
    let admitted: StaticResource | undefined;
    if (resource.kind === 'local') {
      const path = claim(resource.path, owner, 'file');
      if (path !== undefined) admitted = Object.freeze({ ...resource, path });
    } else if (resource.kind === 'external') {
      let url: URL | undefined;
      try {
        url = new URL(resource.url);
      } catch {
        problems.push(`${owner}: external URL ${JSON.stringify(resource.url)} is not absolute`);
      }
      if (url) {
        if (url.protocol !== 'https:') problems.push(`${owner}: external URL must be https:, not ${url.protocol}`);
        else if (url.username || url.password) problems.push(`${owner}: external URL carries credentials`);
        else if (url.origin === origin.origin) {
          problems.push(`${owner}: external URL points at this site; declare it as a local resource`);
        } else admitted = Object.freeze({ ...resource, url: url.href });
      }
    } else {
      problems.push(`${owner}: kind must be "local" or "external"`);
    }
    // Admit by id even when its location failed, so one bad URL does not also
    // report every reference to it as unknown.
    resourceById.set(resource.id, admitted ?? resource);
    if (admitted) resources.push(admitted);
  }

  const collections: CatalogCollection<D>[] = [];
  const seenCollections = new Set<string>();
  const seenIdentities = new Set<string>();
  for (const { collection, documents } of input.collections) {
    const badCollection = collectionProblem(collection);
    if (badCollection) {
      problems.push(badCollection);
      continue;
    }
    if (seenCollections.has(collection)) {
      problems.push(`collection "${collection}" is listed twice`);
      continue;
    }
    seenCollections.add(collection);

    const admitted: CatalogDocument<D>[] = [];
    for (const document of documents) {
      const owner = identityOf({ collection, id: document.id });
      if (document.collection !== collection) {
        problems.push(`${owner}: document belongs to collection "${document.collection}", not "${collection}"`);
        continue;
      }
      if (seenIdentities.has(owner)) {
        problems.push(`${owner}: duplicate document identity`);
        continue;
      }
      seenIdentities.add(owner);

      const path = claim(input.resolvePath(document), owner, 'page');

      let source: DocumentSource | undefined;
      const granted = input.resolveSource?.(document);
      if (granted !== undefined) {
        if (typeof granted.body !== 'string') {
          problems.push(`${owner}: source bytes are not readable text, so it cannot claim a raw-source endpoint`);
        } else if (typeof granted.path === 'string' && extensionOf(granted.path) !== document.sourceFormat) {
          problems.push(
            `${owner}: source path "${granted.path}" does not end in its sourceFormat "${document.sourceFormat}"`,
          );
        } else {
          const sourcePath = claim(granted.path, `${owner} source`, 'file');
          if (sourcePath !== undefined) source = Object.freeze({ path: sourcePath, body: granted.body });
        }
      }

      const referenced: StaticResource[] = [];
      for (const id of input.resolveResources?.(document) ?? []) {
        const resource = resourceById.get(id);
        if (resource === undefined) problems.push(`${owner}: references unknown resource ${JSON.stringify(id)}`);
        else referenced.push(resource);
      }

      if (path !== undefined) {
        admitted.push(
          Object.freeze({
            document: Object.freeze({ ...document }),
            path,
            ...(source ? { source } : {}),
            resources: Object.freeze(referenced),
          }),
        );
      }
    }
    collections.push(Object.freeze({ collection, documents: Object.freeze(admitted) }));
  }

  if (problems.length > 0) {
    throw new Error(`document catalog refused (${problems.length}):\n- ${problems.join('\n- ')}`);
  }
  return Object.freeze({
    origin: origin.origin,
    base,
    collections: Object.freeze(collections),
    resources: Object.freeze(resources),
  });
}

/**
 * The published view: every non-draft document, in consumer order — collections
 * in the order given, documents in theirs. With `collection`, only that one
 * collection (an unknown name returns `[]`). Drafts are excluded here, and every
 * surface built on the catalog applies this view for itself.
 */
export function publishedDocuments<D extends PublishedDocument>(
  catalog: DocumentCatalog<D>,
  collection?: string,
): CatalogDocument<D>[] {
  return catalog.collections
    .filter((c) => collection === undefined || c.collection === collection)
    .flatMap((c) => c.documents.filter((entry) => entry.document.draft !== true));
}

/** The drafts, with their exact resolved paths — what a validator proves was not emitted. */
export function draftDocuments<D extends PublishedDocument>(catalog: DocumentCatalog<D>): CatalogDocument<D>[] {
  return catalog.collections.flatMap((c) => c.documents.filter((entry) => entry.document.draft === true));
}

/** Look a document up by its identity, drafts included. */
export function findDocument<D extends PublishedDocument>(
  catalog: DocumentCatalog<D>,
  identity: DocumentIdentity,
): CatalogDocument<D> | undefined {
  return catalog.collections
    .find((c) => c.collection === identity.collection)
    ?.documents.find((entry) => entry.document.id === identity.id);
}

/**
 * A document's raw-source capability, or the error that says it has none. A
 * document without one still renders as HTML; it cannot claim a source endpoint.
 */
export function documentSource<D extends PublishedDocument>(entry: CatalogDocument<D>): DocumentSource {
  if (entry.source === undefined) {
    throw new Error(
      `${identityOf(entry.document)}: has no raw-source capability. It renders as HTML, but no source ` +
        'endpoint may be claimed for it — grant one with resolveSource in the catalog input.',
    );
  }
  return entry.source;
}

// --- Navigation ------------------------------------------------------------

// Document navigation and the table of contents live in their own module and
// ship on this subpath. It imports only types from this file, so the
// re-export adds no runtime import cycle. See "Document navigation and reference
// integrity" in docs/SPECS.md.
export * from './navigation.js';
