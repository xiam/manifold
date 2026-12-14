/**
 * Document navigation: the consumer's explicit navigation tree, resolved against
 * the publication catalog, and the data a layout renders a sidebar, breadcrumbs,
 * previous/next controls and a table of contents from.
 *
 * Internal module, re-exported through the `…/content` subpath. See "Document
 * navigation and reference integrity" in `docs/SPECS.md`.
 *
 * It returns data and never markup: which elements a sidebar uses, how a group
 * collapses, and how deep a table of contents is styled are the consumer's.
 * Order is never computed: groups and leaves keep the order the consumer
 * declared. Nothing here reads a file, fetches a URL, or emits HTML.
 *
 * It imports only catalog *types*, so `content.ts` can re-export it without a
 * runtime import cycle.
 */

import type {
  CatalogDocument,
  DocumentCatalog,
  DocumentIdentity,
  PublishedDocument,
  StaticResource,
} from './content.js';

// --- The consumer's tree -----------------------------------------------------

/**
 * One node of the consumer's navigation tree. Exactly three kinds:
 *
 * - `group` — a labelled, ordered list of child nodes. It is not a link.
 * - `document` — a reference to a catalog document by identity. Its label
 *   defaults to the document's title.
 * - `resource` — a reference to an admitted static resource by id, local or
 *   external. Its label defaults to the resource's title, and is required when
 *   the resource has none.
 *
 * There is deliberately no free-form link node: every target is something the
 * catalog admitted, so every target can be checked.
 */
export type NavigationNode =
  | { readonly kind: 'group'; readonly label: string; readonly children: readonly NavigationNode[] }
  | { readonly kind: 'document'; readonly collection: string; readonly id: string; readonly label?: string }
  | { readonly kind: 'resource'; readonly id: string; readonly label?: string };

// --- The resolved navigation ---------------------------------------------------

/** A resolved document leaf: its label, its canonical page path, and its catalog entry. */
export type NavigationDocument<D extends PublishedDocument = PublishedDocument> = {
  readonly kind: 'document';
  readonly label: string;
  /** The catalog's canonical page path — what the link points at. */
  readonly href: string;
  readonly entry: CatalogDocument<D>;
};

/** A resolved resource leaf. `href` is the local path or the external URL. */
export type NavigationResource = {
  readonly kind: 'resource';
  readonly label: string;
  readonly href: string;
  readonly resource: StaticResource;
};

export type NavigationGroup<D extends PublishedDocument = PublishedDocument> = {
  readonly kind: 'group';
  readonly label: string;
  readonly children: readonly NavigationItem<D>[];
};

export type NavigationItem<D extends PublishedDocument = PublishedDocument> =
  | NavigationGroup<D>
  | NavigationDocument<D>
  | NavigationResource;

/**
 * A validated navigation tree. Frozen at every level it owns.
 *
 * - `items` — the tree, in declared order, ready for a sidebar.
 * - `sequence` — the document leaves in declared depth-first order. This is the
 *   reading order previous/next follows; resources are never in it.
 */
export type Navigation<D extends PublishedDocument = PublishedDocument> = {
  readonly catalog: DocumentCatalog<D>;
  readonly items: readonly NavigationItem<D>[];
  readonly sequence: readonly NavigationDocument<D>[];
};

/** One breadcrumb. A group crumb has no `href`, because a group is not a page. */
export type Breadcrumb =
  | { readonly kind: 'group'; readonly label: string }
  | { readonly kind: 'document'; readonly label: string; readonly href: string };

/** The documents either side of one document in a navigation's reading order. */
export type AdjacentDocuments<D extends PublishedDocument = PublishedDocument> = {
  readonly previous?: NavigationDocument<D>;
  readonly next?: NavigationDocument<D>;
};

/** How an identity is shown in a message: `collection/id`. Never a lookup key — ids may contain `/`. */
const identityKey = (d: DocumentIdentity): string => `${d.collection}/${d.id}`;
/**
 * The lookup key for an identity: the exact pair. A slash-joined key would let
 * `(guides/chapter, install)` alias the nested id `(guides, chapter/install)`.
 */
const pairKey = (d: DocumentIdentity): string => JSON.stringify([d.collection, d.id]);
const isBlank = (value: unknown): boolean => typeof value !== 'string' || value.trim() === '';

/** Where each listed document sits: its sequence index and its breadcrumb chain. */
type Placement = { readonly index: number; readonly crumbs: readonly Breadcrumb[] };
const placements = new WeakMap<object, ReadonlyMap<string, Placement>>();

/**
 * Resolve the consumer's navigation tree against a catalog, or throw one error
 * that lists every problem found.
 *
 * Refused: a node that is not one of the three kinds; a document node without a
 * string `collection` and `id`, or a resource node without a string `id` (never
 * coerced, so a missing id cannot match a document whose id is "undefined"); a
 * group with a blank label
 * or without a `children` array; a node that contains itself (a cycle, including
 * a group object reused inside its own subtree); a document identity the catalog
 * does not hold; a draft document; the same document placed twice — one tree
 * gives each document exactly one breadcrumb chain; a resource id the catalog
 * did not admit; a resource with neither a label nor a title; a blank label.
 *
 * A published document the tree does not list is legal. It simply has no
 * previous/next and no breadcrumb chain beyond itself. A consumer with several
 * trees (one per manual, a footer) builds one navigation per tree; placement is
 * unique within a tree.
 */
export function buildNavigation<D extends PublishedDocument>(
  catalog: DocumentCatalog<D>,
  tree: readonly NavigationNode[],
): Navigation<D> {
  const problems: string[] = [];
  const documents = new Map<string, CatalogDocument<D>>();
  for (const c of catalog.collections) for (const entry of c.documents) documents.set(pairKey(entry.document), entry);
  const resources = new Map(catalog.resources.map((r) => [r.id, r] as const));

  const placed = new Map<string, Placement>();
  const sequence: NavigationDocument<D>[] = [];
  /** The groups currently being resolved, for cycle detection. */
  const ancestors = new Set<object>();

  const resolve = (nodes: unknown, trail: readonly string[]): NavigationItem<D>[] => {
    const where = trail.length === 0 ? 'navigation' : `navigation › ${trail.join(' › ')}`;
    if (!Array.isArray(nodes)) {
      problems.push(`${where}: children must be an array of navigation nodes`);
      return [];
    }
    const items: NavigationItem<D>[] = [];
    nodes.forEach((node: unknown, position: number) => {
      const at = `${where} [${position}]`;
      if (node === null || typeof node !== 'object') {
        problems.push(`${at}: is not a navigation node`);
        return;
      }
      const n = node as Partial<Record<string, unknown>>;
      if (n.label !== undefined && isBlank(n.label)) {
        problems.push(`${at}: label, when present, must be a non-blank string`);
        return;
      }
      if (n.kind === 'group') {
        if (isBlank(n.label)) {
          problems.push(`${at}: a group needs a non-blank label`);
          return;
        }
        const label = n.label as string;
        if (ancestors.has(node)) {
          problems.push(`${at}: group "${label}" contains itself — a navigation tree cannot be cyclic`);
          return;
        }
        ancestors.add(node);
        const children = resolve(n.children, [...trail, label]);
        ancestors.delete(node);
        items.push(Object.freeze({ kind: 'group', label, children: Object.freeze(children) }));
      } else if (n.kind === 'document') {
        // Compared as given, never coerced: a missing id is not the string "undefined".
        if (typeof n.collection !== 'string' || typeof n.id !== 'string') {
          problems.push(`${at}: a document node needs a string collection and a string id`);
          return;
        }
        const identity = { collection: n.collection, id: n.id };
        const key = pairKey(identity);
        const shown = identityKey(identity);
        const entry = documents.get(key);
        if (entry === undefined) {
          problems.push(`${at}: references unknown document "${shown}"`);
          return;
        }
        if (entry.document.draft === true) {
          problems.push(`${at}: references draft document "${shown}" — navigation never links to a draft`);
          return;
        }
        if (placed.has(key)) {
          problems.push(
            `${at}: places document "${shown}" a second time — a document has one place, and so one breadcrumb chain, per tree`,
          );
          return;
        }
        const label = (n.label as string | undefined) ?? entry.document.title;
        const item: NavigationDocument<D> = Object.freeze({ kind: 'document', label, href: entry.path, entry });
        const crumbs: Breadcrumb[] = trail.map((group) => Object.freeze({ kind: 'group' as const, label: group }));
        crumbs.push(Object.freeze({ kind: 'document', label, href: entry.path }));
        placed.set(key, Object.freeze({ index: sequence.length, crumbs: Object.freeze(crumbs) }));
        sequence.push(item);
        items.push(item);
      } else if (n.kind === 'resource') {
        if (typeof n.id !== 'string') {
          problems.push(`${at}: a resource node needs a string id`);
          return;
        }
        const id = n.id;
        const resource = resources.get(id);
        if (resource === undefined) {
          problems.push(`${at}: references unknown resource ${JSON.stringify(id)}`);
          return;
        }
        const label = (n.label as string | undefined) ?? resource.title;
        if (label === undefined) {
          problems.push(`${at}: resource ${JSON.stringify(id)} has no title, so the node needs a label`);
          return;
        }
        const href = resource.kind === 'local' ? resource.path : resource.url;
        items.push(Object.freeze({ kind: 'resource', label, href, resource }));
      } else {
        problems.push(`${at}: kind ${JSON.stringify(n.kind)} is not "group", "document" or "resource"`);
      }
    });
    return items;
  };

  const items = resolve(tree, []);
  if (problems.length > 0) {
    throw new Error(`navigation refused (${problems.length}):\n- ${problems.join('\n- ')}`);
  }
  const navigation: Navigation<D> = Object.freeze({
    catalog,
    items: Object.freeze(items),
    sequence: Object.freeze(sequence),
  });
  placements.set(navigation, placed);
  return navigation;
}

/** The catalog entry for an identity, or the error that says the catalog has none. */
function lookup<D extends PublishedDocument>(navigation: Navigation<D>, identity: DocumentIdentity) {
  const placement = placements.get(navigation);
  if (placement === undefined) throw new Error('not a navigation built by buildNavigation');
  const entry = navigation.catalog.collections
    .find((c) => c.collection === identity.collection)
    ?.documents.find((d) => d.document.id === identity.id);
  if (entry === undefined) throw new Error(`unknown document "${identityKey(identity)}"`);
  return { entry, placed: placement.get(pairKey(identity)) };
}

/**
 * A document's breadcrumb chain: each enclosing group's label, outermost first,
 * then the document itself. A document the tree does not list has a chain of
 * one — itself. Throws for an identity the catalog does not hold.
 */
export function breadcrumbs<D extends PublishedDocument>(
  navigation: Navigation<D>,
  identity: DocumentIdentity,
): readonly Breadcrumb[] {
  const { entry, placed } = lookup(navigation, identity);
  if (placed) return placed.crumbs;
  return Object.freeze([Object.freeze({ kind: 'document' as const, label: entry.document.title, href: entry.path })]);
}

/**
 * The previous and next documents in the navigation's depth-first reading
 * order, across group boundaries. Resources never count as adjacent. A document
 * the tree does not list has neither. Throws for an identity the catalog does
 * not hold.
 */
export function adjacentDocuments<D extends PublishedDocument>(
  navigation: Navigation<D>,
  identity: DocumentIdentity,
): AdjacentDocuments<D> {
  const { placed } = lookup(navigation, identity);
  if (!placed) return Object.freeze({});
  const previous = navigation.sequence[placed.index - 1];
  const next = navigation.sequence[placed.index + 1];
  return Object.freeze({ ...(previous ? { previous } : {}), ...(next ? { next } : {}) });
}

// --- Table of contents -------------------------------------------------------------

/**
 * One heading as Astro renders it: `render(entry)` returns `headings` of exactly
 * this type, with the `slug` Astro wrote into the heading's `id`. Manifold
 * consumes these and never slugs Markdown itself, so the table of contents and
 * the page cannot disagree about an id.
 */
export type RenderedHeading = import('astro').MarkdownHeading;

/** One table-of-contents entry. `children` are the deeper headings under it. */
export type TocEntry = {
  /** The rendered heading id — the fragment a link points at. */
  readonly id: string;
  readonly text: string;
  /** The heading's own depth, 1–6. Not renumbered. */
  readonly depth: number;
  readonly children: readonly TocEntry[];
};

/** The heading depths a table of contents keeps, inclusive. Defaults: 1 and 6, so nothing is dropped. */
export type TocOptions = { readonly minDepth?: number; readonly maxDepth?: number };

const isDepth = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6;

/**
 * Build table-of-contents data from a page's rendered headings.
 *
 * Ids and order are preserved exactly. Headings outside `[minDepth, maxDepth]`
 * are left out. A heading nests under the nearest earlier kept heading of a
 * smaller depth; one with none is top-level, so a skipped level does not drop or
 * reparent anything.
 *
 * Throws, listing every problem, on: a depth range that is not two integers in
 * 1–6 with `minDepth <= maxDepth`; a heading whose depth is not an integer in
 * 1–6, whose id is blank, or whose text is not a string; and **two headings with
 * one id**, anywhere on the page and whatever the range — a duplicate id is a
 * fragment that can only ever reach the first of them.
 */
export function tableOfContents(headings: readonly RenderedHeading[], options: TocOptions = {}): readonly TocEntry[] {
  const { minDepth = 1, maxDepth = 6 } = options;
  const problems: string[] = [];
  if (!isDepth(minDepth) || !isDepth(maxDepth) || minDepth > maxDepth) {
    problems.push(
      `depth range ${JSON.stringify({ minDepth, maxDepth })} must be two integers in 1–6 with minDepth <= maxDepth`,
    );
  }
  const seen = new Map<string, number>();
  headings.forEach((heading, position) => {
    const at = `heading [${position}]`;
    if (!isDepth(heading.depth)) problems.push(`${at}: depth ${JSON.stringify(heading.depth)} is not an integer in 1–6`);
    if (isBlank(heading.slug)) problems.push(`${at}: id ${JSON.stringify(heading.slug)} is blank`);
    if (typeof heading.text !== 'string') problems.push(`${at}: text is not a string`);
    if (typeof heading.slug === 'string') {
      const first = seen.get(heading.slug);
      if (first !== undefined) {
        problems.push(`${at}: id "${heading.slug}" duplicates heading [${first}] — a fragment reaches only the first`);
      } else {
        seen.set(heading.slug, position);
      }
    }
  });
  if (problems.length > 0) {
    throw new Error(`table of contents refused (${problems.length}):\n- ${problems.join('\n- ')}`);
  }

  type Building = { id: string; text: string; depth: number; children: Building[] };
  const roots: Building[] = [];
  const stack: Building[] = [];
  for (const heading of headings) {
    if (heading.depth < minDepth || heading.depth > maxDepth) continue;
    const entry: Building = { id: heading.slug, text: heading.text, depth: heading.depth, children: [] };
    while (stack.length > 0 && stack[stack.length - 1].depth >= entry.depth) stack.pop();
    (stack.length > 0 ? stack[stack.length - 1].children : roots).push(entry);
    stack.push(entry);
  }
  const freeze = (entries: Building[]): readonly TocEntry[] =>
    Object.freeze(entries.map((e) => Object.freeze({ ...e, children: freeze(e.children) })));
  return freeze(roots);
}
