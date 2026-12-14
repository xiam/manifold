/**
 * The **render** division of the reusable publishing engine.
 *
 * Owns the machine-facing rendering the feed and `llms-full` surfaces need:
 * MDX-to-plain flattening, the feed sanitiser *policy*, URL absolutising, and
 * the component-registry contract that lets a surface which cannot run a
 * component still say what it meant. See "Renderers and the component registry"
 * in `docs/SPECS.md`.
 *
 * What is deliberately *not* here is the rendering of a project's components.
 * Astro's `render()` lives in a virtual module that exists only inside a
 * project's build, and this package's tests run in plain Node — so running a
 * component is a project capability, supplied to the feed renderer as a
 * `renderBody` closure over the Container the route creates. The engine
 * takes the HTML and owns everything that happens to it afterwards.
 */

import { createProcessor } from '@mdx-js/mdx';
import { Parser } from 'htmlparser2';
import remarkMath from 'remark-math';

/**
 * The attribute a component stamps on its outermost element so every surface
 * can find it again after rendering.
 *
 * Rendered HTML does not carry a component's identity — a `<figure>` is a
 * `<figure>`. Without this, the only way to know a diagram was here is to guess
 * from the markup, and a guess cannot tell a component that rendered nothing
 * from one that was never there.
 */
export const COMPONENT_MARKER = 'data-component';

/** What one component becomes on a surface that cannot run it. */
export type ComponentFallback = {
  /**
   * Markup for the feed, when the component's own server render is not usable
   * there. `null` means the component server-renders to static HTML already and
   * the feed carries that render verbatim — true of everything this site
   * registers, because it ships no client-side components.
   *
   * **It takes the component's rendered region, not its props** — which is an
   * asymmetry with `textFallback` below, and an honest one. `textFallback` is
   * consumed by the MDX flattener, which has parsed the source and therefore has
   * the props. The feed has neither: it is handed rendered HTML, and the props
   * stopped existing when the component ran. The signature accepts rendered
   * HTML rather than props so it matches what its feed caller actually supplies.
   *
   * What comes back replaces that region and is then held to the same contract
   * as any other render: it must carry the `data-component` marker and the
   * `feedElement` below, and it is sanitised like everything else — a fallback
   * is markup for a feed, not a way past the allow-list.
   */
  htmlFallback: null | ((rendered: string) => string);

  /**
   * Plain text, for surfaces with no markup. Never `null`: a diagram is an
   * inlined SVG and a figure is an `<img>`, and both vanish entirely when markup
   * is stripped, taking their meaning with them.
   */
  textFallback: (props: Record<string, unknown>) => string;

  /**
   * The element the server render must produce, named so the build can prove it
   * did. A component that fails to render does not fail loudly — it renders to
   * nothing, and the post syndicates with a hole where the picture was.
   */
  feedElement: string;
};

/**
 * The registry: every component a project's posts may use, and what each one
 * means without a runtime.
 *
 * The *shape* is the engine's and its field names are not a consumer's to
 * rename; the *contents* are a project input. The engine never hard-codes a
 * component name.
 */
export type ComponentRegistry = Record<string, ComponentFallback>;

/**
 * Every component name stamped into a rendered HTML string.
 *
 * Shared so the feed and a project's own build checks ask the question the same
 * way, rather than each carrying its own pattern for the same attribute.
 */
export function markedComponents(html: string): string[] {
  return componentRegions(html).map((region) => region.name);
}

/** One element in a rendered item, as the parser saw it. */
type ParsedElement = { tag: string; attribs: Record<string, string>; start: number; end: number };

/**
 * Every element in an item, with its real attributes and its exact extent.
 *
 * **Parsed, not matched.** Three review rounds found the same class of defect in
 * the hand-written version of this, and each time the repair grew a new one: a
 * marker-shaped string inside a `title` counted as a marker; `includes('<p')`
 * accepted a `<pre>`; a `src` suffix inside `data-src` shielded the real `src`
 * behind it. Every one of those is the same mistake, which is asking a
 * structural question with a substring test.
 *
 * **Manifold's own parser, and only its own.** This used to claim it mattered
 * that the parser is the one `sanitize-html` uses, "so the feed's checks and
 * the feed's sanitiser agree about what the document is". That is not what the
 * code does: every comparison built on this function has manifold's parser on
 * *both* sides — `componentRegions(rendered)` against
 * `componentRegions(sanitised)` — so the sanitiser's internal parser produces
 * the string and then takes no part in the verdict. Confirmed by forcing
 * `sanitize-html` onto a different parser major and re-running the suites
 * unchanged. The exact pin is for reproducibility, and staying inside the
 * sanitiser's declared range keeps the two requirements overlapping, which
 * permits deduplication without promising it; neither is a correctness
 * coupling. `docs/SPECS.md` states the contract; this note does not restate it.
 */
function parseElements(html: string): ParsedElement[] {
  const elements: ParsedElement[] = [];
  const open: number[] = [];
  const parser: Parser = new Parser(
    {
      onopentag(tag, attribs) {
        open.push(elements.length);
        elements.push({ tag, attribs, start: parser.startIndex, end: parser.endIndex + 1 });
      },
      onclosetag() {
        const index = open.pop();
        if (index !== undefined) elements[index].end = parser.endIndex + 1;
      },
    },
    // Attribute case is preserved for the same reason the sanitiser preserves
    // it: `viewBox` is not `viewbox`. Source positions need no option — this
    // parser always tracks them.
    { lowerCaseAttributeNames: false, recognizeSelfClosing: true },
  );
  parser.write(html);
  parser.end();
  return elements;
}

/** Where one component's own markup begins and ends inside a rendered item. */
export type ComponentRegion = { name: string; start: number; end: number };

/**
 * Every marked component's own region, outermost first.
 *
 * A component's *identity* is one attribute, but the questions worth asking are
 * about its *contents* — did this component's render survive, is this the markup
 * a feed should carry — and a marker alone cannot answer either. Knowing where
 * the element ends is what turns "there is an svg somewhere in this item" into
 * "this component rendered one".
 */
export function componentRegions(html: string): ComponentRegion[] {
  return parseElements(html)
    .filter((element) => typeof element.attribs[COMPONENT_MARKER] === 'string')
    .map((element) => ({ name: element.attribs[COMPONENT_MARKER], start: element.start, end: element.end }));
}

/**
 * Replace each component's region with what its registry entry says a feed
 * should carry instead.
 *
 * **A region is skipped only when an ancestor was actually replaced**, not
 * whenever it is nested. Replacing a component replaces everything inside it, so
 * editing within markup that is about to be discarded is meaningless — but an
 * outer component with no fallback is not discarded, and its children's
 * fallbacks are still owed. Because `componentRegions` returns document order,
 * an ancestor is always considered before its descendants, so the replaced set
 * is complete by the time a nested region is judged. The replacements are then
 * disjoint by construction, and applied back to front so an earlier one cannot
 * move a later one's offsets.
 *
 * A replacement must carry the marker of the component it replaced. Without
 * that the component is simply gone — from the feed and from the survival
 * inventory that is supposed to notice — so a fallback that drops its own
 * identity fails the build rather than passing every check by disappearing.
 */
export function withHtmlFallbacks(html: string, registry: ComponentRegistry): string {
  const regions = componentRegions(html);
  const replacing: ComponentRegion[] = [];
  for (const region of regions) {
    const covered = replacing.some((other) => other.start <= region.start && region.end <= other.end);
    if (!covered && registry[region.name]?.htmlFallback) replacing.push(region);
  }

  let out = html;
  for (const region of [...replacing].sort((a, b) => b.start - a.start)) {
    const fallback = registry[region.name]!.htmlFallback!;
    const replacement = fallback(html.slice(region.start, region.end));
    if (!markedComponents(replacement).includes(region.name)) {
      throw new Error(
        `the html fallback for <${region.name}> returned markup that does not carry ` +
          `${COMPONENT_MARKER}="${region.name}", so the component would vanish from the feed and from the ` +
          'check that is supposed to notice. A fallback replaces what a component renders, not that it rendered.',
      );
    }
    out = out.slice(0, region.start) + replacement + out.slice(region.end);
  }
  return out;
}

/*
 * ---------------------------------------------------------------------------
 * MDX flattening
 * ---------------------------------------------------------------------------
 *
 * An `.mdx` post, flattened to plain Markdown.
 *
 * A text surface has no markup and no runtime, so a component is not degraded
 * there — it is simply absent, taking its meaning with it. A post about a
 * diagram becomes a post that refers to a diagram nobody can see. The registry
 * above exists to answer that, and this is the surface that consumes its
 * `textFallback`.
 *
 * **The prose is spliced, not re-serialised.** The obvious implementation parses
 * to an AST and stringifies it back, which reformats the entire document on the
 * way through: emphasis markers change, list bullets change, tables lose their
 * alignment, and characters get escaped that were not escaped before. The post
 * would still *mean* the same thing and would no longer *be* the same text, on a
 * site whose whole premise is that the Markdown is the source of truth. So the
 * source string is edited in place at the offsets the parser reports, and
 * everything the parser did not point at survives byte-for-byte.
 *
 * **The parser is the MDX compiler**, with the build's own remark plugins.
 * Nothing else can tell an import from a line of prose that looks like one, or a
 * component from an ordinary `<span>`, and a hand-written scanner for either has
 * already been wrong once in this repository. Without `remark-math` a
 * `\frac{a}{b}` inside `$$…$$` reads as a JSX expression and every post with
 * maths in it fails.
 *
 * **That premise holds on one route only.** `@mdx-js/mdx`
 * is manifold's own parser for this flattening and for the `.md`/`.mdx` source
 * surfaces. It is *also* the consumer's compiler only when the site names the
 * unified processor explicitly
 * (`markdown: { processor: unified({ remarkPlugins: [remarkMath] }) }`), and
 * that is why it stays an exact shared peer. Astro 7's default processor is
 * satteri, which compiles MDX through its own pipeline and runs no remark
 * plugins. On that route the parse and the compile were verified to agree on
 * ordinary MDX constructs (frontmatter, headings, links and anchors,
 * components, comments, raw HTML, ESM and expressions), but not on
 * mathematics, and the peer guarantees none of it. GFM tables, footnotes and
 * directives were not exercised on either route.
 */

/**
 * The same configuration the site builds with — on the unified route, where
 * the site's `remarkPlugins` are `[remarkMath]`. A parser that disagrees with
 * the compiler about what the file says is not reading the file. On the default
 * route there is no shared configuration to match; see the note above.
 */
const processor = createProcessor({ remarkPlugins: [remarkMath] });

/** Node types that carry MDX-only meaning, and therefore cannot reach plain text. */
const ESM = 'mdxjsEsm';
const JSX = new Set(['mdxJsxFlowElement', 'mdxJsxTextElement']);
const EXPRESSION = new Set(['mdxFlowExpression', 'mdxTextExpression']);

/**
 * Whether a JSX name is a component or an ordinary HTML element.
 *
 * JSX's own rule, because it is the one MDX applies: a capitalised name or a
 * dotted one resolves to a value in scope, anything else is a literal tag.
 * `<div>` is raw HTML, which Markdown has always allowed and which is left
 * exactly where it is.
 */
const isComponent = (name: string): boolean => /^[A-Z]/.test(name) || name.includes('.');

/** An edit to apply to the source, as a half-open range and its replacement. */
type Edit = { start: number; end: number; text: string };

/** Where a node sits in the source, or a refusal to guess. */
function span(node: any, where: string): { start: number; end: number } {
  const { start, end } = node.position ?? {};
  if (typeof start?.offset !== 'number' || typeof end?.offset !== 'number') {
    throw new Error(`${where}: the parser reported a ${node.type} with no source position, so it cannot be replaced.`);
  }
  return { start: start.offset, end: end.offset };
}

/**
 * A component's props, and which of them have no value until the module runs.
 *
 * `<Foo bare />` is `true`; `<Foo x="s" />` is the string; `<Foo x={e} />` is an
 * expression, so it is `undefined` here and its name is recorded as unknown.
 *
 * A spread is refused outright rather than degraded, because it is the one case
 * where the transform cannot even enumerate what it is dropping.
 */
function readableProps(node: any, where: string): { props: Record<string, unknown>; unknown: Set<string> } {
  const props: Record<string, unknown> = {};
  const unknown = new Set<string>();

  for (const attribute of node.attributes ?? []) {
    if (attribute.type !== 'mdxJsxAttribute') {
      throw new Error(
        `${where}: <${node.name}> spreads its props, so no surface without a runtime can say what it contains.`,
      );
    }
    const { value } = attribute;
    if (value === null) props[attribute.name] = true;
    else if (typeof value === 'string') props[attribute.name] = value;
    else {
      props[attribute.name] = undefined;
      unknown.add(attribute.name);
    }
  }
  return { props, unknown };
}

/**
 * Run a fallback over props, refusing when it reads one it cannot see.
 *
 * An expression prop is fine as long as the fallback does not consult it —
 * `svg={enzymeKinetics}` and `src={dampedResponse}` are assets, and the meaning
 * of both components lives in the literal `alt` and `caption` strings beside
 * them. This was originally written as a *documented limit* instead, and that
 * was the wrong call: `caption={computedCaption}` then produced
 * `[image: A damped response]` with the caption's sentence missing, the build
 * succeeded, and the guideline check passed. A limit whose symptom is silent
 * loss is not a limit, it is a defect with an explanation attached.
 *
 * So the props are handed over behind a proxy that records which unreadable ones
 * were touched. Nothing is guessed about the fallback: it is observed.
 */
function fallbackText(fallback: ComponentFallback, node: any, where: string): string {
  const { props, unknown } = readableProps(node, where);
  const consulted = new Set<string>();

  const watch = (key: string | symbol) => {
    if (typeof key === 'string' && unknown.has(key)) consulted.add(key);
  };
  const observed = new Proxy(props, {
    get(target, key) {
      watch(key);
      return Reflect.get(target, key);
    },
    has(target, key) {
      watch(key);
      return Reflect.has(target, key);
    },
    /*
     * Reading a property is not the only way to look at one.
     * `Object.getOwnPropertyDescriptor(props, 'caption')` — and
     * `getOwnPropertyDescriptors`, which is built from this trap and `ownKeys` —
     * hands back a descriptor whose `value` is `undefined`, and a fallback that
     * branches on it produced "caption missing" text with the build still
     * green. Observation is observation however it is spelled.
     */
    getOwnPropertyDescriptor(target, key) {
      watch(key);
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });

  const text = fallback.textFallback(observed).trim();

  if (consulted.size > 0) {
    throw new Error(
      `${where}: the text fallback for <${node.name}> reads ` +
        `${[...consulted].map((name) => `\`${name}\``).join(', ')}, which is written as an expression and has ` +
        'no value until the module runs — so the text would silently come out thinner than the component. ' +
        'Write the value as a literal attribute, or register a fallback that does not read it.',
    );
  }
  return text;
}

/** Parse, naming the file when MDX refuses it. */
function parse(source: string, where: string): any {
  try {
    return processor.parse(source);
  } catch (err) {
    throw new Error(`${where}: MDX could not parse it (${(err as Error).message.split('\n')[0]})`);
  }
}

/**
 * Every MDX-only construct still present in a document, by name.
 *
 * Used on the *output*, where the answer must be none. Asking the compiler again
 * is the only honest way to state "this contains no component syntax": a search
 * for `<` or `import` is a search for the spellings its author remembered, and
 * this module's whole reason for existing is that those searches have been wrong
 * before.
 */
function mdxConstructsIn(source: string, where: string): string[] {
  const found: string[] = [];
  const visit = (node: any) => {
    if (node.type === ESM) found.push('an import or export');
    else if (EXPRESSION.has(node.type)) found.push('a `{…}` expression');
    else if (JSX.has(node.type)) {
      if (node.name == null) found.push('a <> fragment');
      else if (isComponent(node.name)) found.push(`<${node.name}>`);
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(parse(source, where));
  return [...new Set(found)];
}

/**
 * Flatten one post's body to plain Markdown.
 *
 * `.md` needs nothing done to it — it is already plain Markdown, and the
 * cheapest correct transform is none at all. `.mdx` loses its imports and trades
 * each component for what the registry says it means.
 *
 * Throws rather than degrades. Every failure here is a post shipping with a hole
 * in it, and a hole is exactly what does not announce itself.
 */
export function plainMarkdown(
  body: string,
  { where, mdx, registry }: { where: string; mdx: boolean; registry: ComponentRegistry },
): string {
  if (!mdx) return body;

  const edits: Edit[] = [];
  /** What each replaced component became, so the result can be checked for it. */
  const replacements: string[] = [];

  /**
   * Delete a **block** node, and the blank lines it leaves behind with it.
   *
   * Trailing whitespace is swallowed here rather than by collapsing blank runs
   * across the whole document afterwards: inside a fenced code block a blank
   * line is content, and a tidy-up that cannot tell the difference would quietly
   * edit somebody's code sample.
   */
  const removeBlock = (node: any) => {
    const { start, end } = span(node, where);
    const blankLine = /[ \t]*\n/y;
    blankLine.lastIndex = end;
    let after = end;
    while (blankLine.exec(body)) after = blankLine.lastIndex;
    edits.push({ start, end: after, text: '' });
  };

  /**
   * Delete an **inline** node, and nothing else.
   *
   * The distinction is not tidiness. `removeBlock` swallows the newline that
   * ends its own line, which is right for an import sitting alone at the top of
   * a document and destructive inline: a comment at the end of a paragraph,
   * followed by a `## Important result` heading, became one line — and the
   * heading stopped being a heading. The build succeeded and the guideline check
   * passed. One helper served both cases until a reviewer wrote the post that
   * told them apart.
   */
  const removeInline = (node: any) => {
    edits.push({ ...span(node, where), text: '' });
  };

  const visit = (node: any) => {
    if (node.type === ESM) {
      removeBlock(node);
      return;
    }

    if (EXPRESSION.has(node.type)) {
      // An MDX comment is an expression holding no statements, and it is already
      // invisible on every other surface — so deleting it is what the author
      // asked for. Refusing it would fail the build over a note to self, with
      // advice ("write the value into the prose") that makes no sense for a
      // comment.
      if (node.data?.estree?.body?.length === 0) {
        if (node.type === 'mdxTextExpression') removeInline(node);
        else removeBlock(node);
        return;
      }
      throw new Error(
        `${where}: contains a \`{…}\` expression, which has no meaning on a surface with no runtime. ` +
          'Write the value into the prose, or move it inside a component that registers a text fallback.',
      );
    }

    if (JSX.has(node.type)) {
      if (node.name == null) {
        throw new Error(`${where}: contains a <> fragment, which nothing outside MDX can read.`);
      }
      if (isComponent(node.name)) {
        const fallback = registry[node.name];
        if (!fallback) {
          throw new Error(
            `${where}: uses <${node.name}> but it is not registered in the component registry, ` +
              'so no surface that cannot run it knows what it means.',
          );
        }
        const text = fallbackText(fallback, node, where);
        if (text === '') {
          throw new Error(
            `${where}: the text fallback for <${node.name}> is empty, which leaves a hole exactly where ` +
              'the component was rather than saying what it showed.',
          );
        }
        edits.push({ ...span(node, where), text });
        replacements.push(text);
        // Deliberately not descending: the fallback replaces the element and
        // everything inside it. A registered component's children are its own to
        // describe.
        return;
      }
    }

    for (const child of node.children ?? []) visit(child);
  };
  visit(parse(body, where));

  // Back to front, so an earlier edit cannot move a later one's offsets.
  let out = body;
  for (const { start, end, text } of edits.sort((a, b) => b.start - a.start)) {
    out = out.slice(0, start) + text + out.slice(end);
  }
  out = out.replace(/^\n+/, '');

  /*
   * Two proofs, for the same reason the feed carries two: they fail apart. The
   * first says nothing MDX-only survived; it would still pass a transform that
   * deleted every component instead of describing it. The second says each
   * component left its meaning behind.
   */
  const remaining = mdxConstructsIn(out, `${where} (flattened)`);
  if (remaining.length > 0) {
    throw new Error(`${where}: flattened output still contains ${remaining.join(', ')}.`);
  }
  for (const text of replacements) {
    if (!out.includes(text)) {
      throw new Error(`${where}: flattened output is missing the fallback text \`${text}\`.`);
    }
  }

  return out;
}

/*
 * ---------------------------------------------------------------------------
 * Feed sanitiser policy
 * ---------------------------------------------------------------------------
 */

/**
 * What a project may add to the feed allow-list.
 *
 * The type is only the **carrier**. Every entry is validated against the
 * rejection rule below before it is merged, because the type admits strings the
 * policy must refuse.
 */
export type FeedSanitiserExtension = { tags?: string[]; attributes?: Record<string, string[]> };

/**
 * What a post is allowed to carry into somebody else's reader.
 *
 * An allow-list rather than a block-list, for the same reason the request checks
 * enumerate what fetches rather than what does not: a block-list is a list of
 * the things its author thought of.
 *
 * This base is the engine's, because it is a security and portability boundary
 * every consumer needs identically. A project's own renderers add their elements
 * through `FeedSanitiserExtension`; they never edit this list.
 */
const BASE_TAGS = [
  'h2', 'h3', 'h4', 'h5', 'h6',
  'p', 'br', 'hr',
  'strong', 'em', 'del', 's', 'sub', 'sup', 'abbr', 'kbd', 'mark', 'small',
  'ul', 'ol', 'li',
  'blockquote', 'figure', 'figcaption',
  'pre', 'code',
  'a', 'img',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption',
  // Mathematics is MathML, and MathML is markup — dropping it would leave an
  // equation as a run of unspaced digits and letters.
  'math', 'semantics', 'annotation', 'mrow', 'mi', 'mn', 'mo', 'ms', 'mtext',
  'mfrac', 'msqrt', 'mroot', 'msub', 'msup', 'msubsup', 'munder', 'mover',
  'munderover', 'mtable', 'mtr', 'mtd', 'mspace', 'mpadded', 'mphantom',
  'mstyle', 'menclose', 'mfenced',
];

const BASE_ATTRIBUTES: Record<string, string[]> = {
  a: ['href', 'title'],
  img: ['src', 'alt', 'width', 'height'],
  th: ['scope', 'colspan', 'rowspan'],
  td: ['colspan', 'rowspan'],
  code: ['class'],
  ol: ['start'],
  math: ['display', 'xmlns'],
  annotation: ['encoding'],
  /*
   * `id` on everything, because a fragment is only a link if its target
   * survives. Dropping it broke two things silently: every footnote link pointed
   * at a `user-content-fn-*` anchor that no longer existed in the item, and
   * `aria-labelledby="ek-title ek-desc"` on a diagram named a `<title>` and
   * `<desc>` whose ids had been stripped — so the accessible name resolved to
   * nothing. Both survived every check, because the check for the first only
   * fires on anchors the item defines, and there were none left to fire on.
   *
   * The cost is honest and smaller: an id can collide with one in the reader's
   * own document. Astro already prefixes footnote ids with `user-content-` for
   * exactly that reason. A broken footnote and a diagram with no accessible name
   * are the worse trade.
   */
  '*': ['id', COMPONENT_MARKER],
};

/**
 * The elements an extension may add: a **positive, finite** classification of
 * markup the engine has vetted as inert for syndication.
 *
 * This replaces a deny-list of elements that "can execute or fetch". A deny-list
 * is a list of the dangerous elements its author thought of — the exact failure
 * the rest of this file avoids, reappearing at the one gate that faced a consumer
 * rather than a post. It was one spelling short: `animateColor` is an SVG
 * animation element (the HTML parser adjusts `animatecolor` to it) that can
 * rewrite another element's attribute after load, and it was absent, so a hostile
 * extension could add it. Naming what is *allowed* cannot go stale in the
 * dangerous direction: an element nobody vetted is refused by default.
 *
 * Membership is inertness, demonstrated by need — the SVG shapes, containers, and
 * text a diagram inlines, plus the one HTML sectioning element a second consumer
 * uses. Deliberately absent: anything that fetches (`use`, `image`, `feImage`),
 * animates (`animate`, `animateColor`, `animateMotion`, `animateTransform`,
 * `set`, `mpath`, `discard`), or hosts foreign content (`foreignObject`). A novel
 * element joins by an engine edit that vets it — a security review of one
 * addition, the honest boundary, rather than a promise that the next spelling was
 * foreseen.
 */
const INERT_EXTENSION_TAGS = new Set([
  // Inert SVG: shapes, containers, and text. No fetch, no animation, no foreign
  // content — those elements are absent on purpose (see above).
  'svg', 'g', 'defs', 'marker',
  'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'title', 'desc',
  // Inert HTML sectioning.
  'aside',
]);

/**
 * The base tags, as a set. An extension may name one — re-adding a base tag is a
 * harmless no-op — so admission is "vetted-inert **or** already base", and the
 * gate stays a positive allow-list either way.
 */
const BASE_TAG_SET = new Set(BASE_TAGS.map((tag) => tag.toLowerCase()));

/**
 * Attributes that name a URL a feed item must carry absolutely. A feed item is
 * read on someone else's origin, so `/posts/x/` and `/_astro/y.webp` mean
 * nothing by the time they arrive.
 */
const URL_ATTRIBUTES: [tag: string, attribute: string][] = [
  ['a', 'href'],
  ['img', 'src'],
];

/**
 * A value that reaches outside this document, or executes.
 *
 * Checking attribute *names* is not enough, which is the second half of the same
 * lesson. `fill` and `stroke` are geometry attributes on this site's diagrams and
 * are inert with a colour in them — and `fill="url(https://tracker.invalid/x#p)"`
 * is a paint server fetched from a third party, on a surface whose whole posture
 * is that it makes no third-party request. A same-document `url(#gradient)` is
 * exactly what a diagram legitimately uses, so that one passes; anything else
 * does not.
 *
 * The scheme half is belt-and-braces: sanitize-html already enforces schemes on
 * `href`/`src`/`cite`, and this covers whatever an extension added beside them.
 */
const URL_FUNCTION = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']*))\s*\)/gi;

/**
 * A `url()` reference in this value that leaves the document, or `null`.
 *
 * The payload is parsed rather than pattern-matched at the opening paren. The
 * first version of this tested `url\(\s*['"]?(?!#)` and rejected
 * `url('#gradient')` — the optional quote backtracks to empty, and the
 * lookahead then reads the quote instead of the `#`. It also carried a
 * context-free scan for `javascript:`/`data:` anywhere in a value, which
 * rejected `title="Data: details"`. Both were the same mistake: judging text
 * without knowing what the text is. Schemes are the business of the attributes
 * that can act as URLs — sanitize-html enforces them on `href`/`src`/`cite`, and
 * an extension may not add another — so what is left for this guard is the one
 * thing those checks do not cover, a paint or filter reference reaching out of
 * the document from any attribute at all.
 */
/**
 * The functions an extension attribute's value may call.
 *
 * A **closed** list, which is the point. Every previous version of this check
 * was a denylist wearing an allow-list's clothes: it enumerated the attributes
 * thought to be CSS-valued (and missed `shape-inside`) and the functions thought
 * to fetch (and missed `image-set`). CSS and SVG keep adding ways to name a
 * resource, so a list of the ones an author remembered is exactly the shape this
 * whole file exists to avoid. Naming what is *allowed* cannot go stale in the
 * dangerous direction: a spelling nobody anticipated is refused by default, and
 * a consumer who needs one asks for it.
 *
 * Colour and geometry, in other words — which is what a diagram's presentation
 * attributes are. `var()` is deliberately absent: it resolves to whatever a
 * custom property holds, which is a value this check never saw.
 */
const SAFE_CSS_FUNCTIONS = new Set([
  'rgb', 'rgba', 'hsl', 'hsla', 'hwb', 'lab', 'lch', 'oklab', 'oklch',
  'calc', 'min', 'max', 'clamp',
  'translate', 'translatex', 'translatey', 'scale', 'scalex', 'scaley',
  'rotate', 'skew', 'skewx', 'skewy', 'matrix',
]);

/**
 * A function call in a CSS-ish value: `name(`, after escapes are resolved.
 *
 * The identifier is matched without consuming what precedes it. A pattern that
 * ate the preceding character resumed scanning *after* the `(` of `rgb(`, which
 * is the only delimiter that could introduce the `var(` immediately inside it —
 * so `rgb(var(--x))` reported one function and hid the other. Nesting is the
 * ordinary shape of a CSS value, not an edge case.
 */
const FUNCTION_TOKEN = /([a-zA-Z-][a-zA-Z0-9_-]*)\s*\(/g;

/** Whether the identifier at `index` is a whole one rather than a tail. */
const startsIdentifier = (value: string, index: number): boolean =>
  index === 0 || !/[a-zA-Z0-9_-]/.test(value[index - 1]);

/**
 * A CSS value with its identifier escapes resolved.
 *
 * `url(` is a *token*, and CSS lets any character in it be written as an escape:
 * `u\\72l(https://…)` and `\\75rl(…)` are the same function, and a literal
 * search for `url(` sees neither. Decoding first is what makes the search a
 * question about CSS rather than about spelling.
 */
function decodeCssEscapes(value: string): string {
  return value.replace(/\\(?:([0-9a-fA-F]{1,6})[ \t\n\f\r]?|(.))/gs, (whole, hex, literal) => {
    if (hex !== undefined) {
      const code = Number.parseInt(hex, 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return literal ?? whole;
  });
}

/**
 * Attributes a browser parses as CSS. The SVG 2 presentation attributes, which
 * is a standardised set rather than an open one.
 *
 * This decides *which of the two questions below* a value has to answer, and it
 * is why an `aria-label` reading `Response f(t)` is prose while a `fill` reading
 * `rgb(var(--x))` is a function call. Nothing outside this list is CSS to a
 * browser, so treating an accessible name as a stylesheet was the checker being
 * wrong about the document rather than the document being dangerous.
 */
const PRESENTATION_ATTRIBUTES = new Set([
  'alignment-baseline', 'baseline-shift', 'clip', 'clip-path', 'clip-rule', 'color',
  'color-interpolation', 'color-interpolation-filters', 'color-profile', 'color-rendering',
  'cursor', 'direction', 'display', 'dominant-baseline', 'enable-background', 'fill',
  'fill-opacity', 'fill-rule', 'filter', 'flood-color', 'flood-opacity', 'font-family',
  'font-size', 'font-size-adjust', 'font-stretch', 'font-style', 'font-variant',
  'font-weight', 'glyph-orientation-horizontal', 'glyph-orientation-vertical',
  'image-rendering', 'isolation', 'kerning', 'letter-spacing', 'lighting-color',
  'marker', 'marker-end', 'marker-mid', 'marker-start', 'mask', 'mask-type', 'opacity',
  'overflow', 'paint-order', 'pointer-events', 'shape-image-threshold', 'shape-inside',
  'shape-margin', 'shape-outside', 'shape-rendering', 'stop-color', 'stop-opacity',
  'stroke', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin',
  'stroke-miterlimit', 'stroke-opacity', 'stroke-width', 'text-anchor', 'text-decoration',
  'text-overflow', 'text-rendering', 'transform', 'transform-origin', 'unicode-bidi',
  'vector-effect', 'visibility', 'white-space', 'word-spacing', 'writing-mode',
  'background', 'background-image', 'style',
]);

/**
 * Why an extension attribute's value is not inert, or `null`.
 *
 * Two questions, and only one of them depends on knowing the grammar:
 *
 * - **Can it name a resource?** `url()` is checked in *every* extension
 *   attribute, at any nesting, with escapes resolved, and only a same-document
 *   `#fragment` passes. This needs no list and cannot go stale.
 * - **Can it call something?** Only where the browser parses the value as CSS —
 *   a presentation attribute — where every function must be on the closed inert
 *   list. `image-set(…)`, `element(…)`, and whatever CSS adds next are refused
 *   because they are not on it.
 *
 * Applying the second question everywhere is what made `aria-label="Response
 * f(t)"` an error. Applying the first everywhere is deliberate: prose that
 * genuinely contains `url(https://…)` is refused, and that is the safe direction
 * to be wrong in.
 */
function unsafeCssValue(raw: string, isCss: boolean): string | null {
  const value = decodeCssEscapes(raw);

  for (const match of isCss ? value.matchAll(FUNCTION_TOKEN) : []) {
    if (!startsIdentifier(value, match.index)) continue;
    const fn = match[1].toLowerCase();
    if (fn === 'url') continue;
    if (!SAFE_CSS_FUNCTIONS.has(fn)) {
      return `calls ${fn}(), which is not one of the inert functions a feed allows`;
    }
  }

  if (!/url\(/i.test(value)) return null;
  let seen = 0;
  for (const match of value.matchAll(URL_FUNCTION)) {
    seen += 1;
    const target = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!target.startsWith('#')) return `references ${target || '(empty)'}, which is outside this document`;
  }
  // A `url(` this could not parse is not a `url(` anyone should serve.
  return seen === (value.match(/url\(/gi) ?? []).length ? null : 'contains a malformed url() reference';
}

/**
 * Attributes that name a URL. An extension may not add one: the feed's own
 * absolutising knows a fixed short list of places a URL can be, and an attribute
 * it does not know about would travel unresolved into somebody's reader.
 */
const URL_BEARING = new Set([
  'href', 'src', 'srcset', 'ping', 'action', 'formaction', 'data', 'poster',
  'background', 'cite', 'longdesc', 'manifest', 'profile', 'usemap', 'codebase',
  'xlink:href',
  /*
   * A base attribute names no resource itself and moves every relative
   * reference under it, which is the whole point of refusing it: with
   * `xml:base="https://tracker.invalid/"` in scope, a `url(#fragment)` that
   * every check reads as same-document resolves somewhere else entirely. A
   * value guard that judges references one at a time cannot see it.
   */
  'xml:base', 'xlink:base',
]);

/** Why one extension entry was refused, or `null` when it is acceptable. */
function rejectTag(tag: string): string | null {
  if (!/^[a-zA-Z][a-zA-Z0-9-]*$/.test(tag)) return 'is not an element name';
  /*
   * A hyphen makes it a custom element, and a custom element is a name a
   * reader's own document may already have registered — at which point the
   * feed's markup runs that reader's constructor. The element does not have to
   * do anything itself; being namable is enough. Named before the allow-list so
   * the refusal says *why* rather than only "not vetted".
   */
  if (tag.includes('-')) return 'is a custom-element name, which a reader document could upgrade and run';
  /*
   * Positive admission: a vetted-inert element, or one the base already allows.
   * Everything else — a scripting or fetching element, an SVG animation element
   * like `animateColor`, anything the engine has not classified — fails closed.
   * This is the gate the stop condition rests on: an allow-list, not a deny-list
   * that the next spelling can slip past.
   */
  const lower = tag.toLowerCase();
  if (!INERT_EXTENSION_TAGS.has(lower) && !BASE_TAG_SET.has(lower)) {
    return 'is not one of the elements the feed has vetted as inert for syndication';
  }
  return null;
}

/**
 * Inert **structural** attribute names an extension may add: SVG geometry and
 * the handful of markup attributes a diagram or a section needs, none of which a
 * browser parses as CSS or fetches. Stored lowercased and matched case-insensitively,
 * so `viewBox` and `viewbox`, `markerWidth` and `markerwidth` are the same
 * admission (the sanitiser preserves the author's case afterwards). Presentation
 * attributes are *not* here — they are their own category below, because their
 * values are held to the CSS grammar.
 */
const INERT_STRUCTURAL_ATTRIBUTES = new Set([
  'xmlns', 'viewbox', 'width', 'height',
  'd', 'points', 'cx', 'cy', 'r', 'rx', 'ry',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'dx', 'dy',
  'markerwidth', 'markerheight', 'refx', 'refy', 'orient', 'markerunits',
  'rel', 'title', 'start',
]);

/**
 * Whether an attribute name is one the engine has classified inert for
 * syndication — the positive half of extension attribute admission.
 *
 * Four closed categories, none of which can name a resource the browser fetches
 * or carry a stylesheet: ARIA/`role` metadata, `data-*` (inert by the HTML spec),
 * a CSS **presentation** attribute (admitted here, held to the closed value
 * grammar by `unsafeCssValue`), and the vetted structural set above. A name in
 * none of them — `attributionsrc`, `ping`, tomorrow's fetching attribute — is not
 * inert, so it fails closed. `style` and the URL-bearing presentation shorthands
 * (`background`) are refused *before* this runs, in `rejectAttribute`.
 */
function isInertExtensionAttribute(lower: string): boolean {
  if (lower === 'role' || /^aria-[a-z]+$/.test(lower)) return true;
  if (/^data-[a-z0-9-]*$/.test(lower)) return true;
  if (PRESENTATION_ATTRIBUTES.has(lower)) return true;
  return INERT_STRUCTURAL_ATTRIBUTES.has(lower);
}

function rejectAttribute(attribute: string): string | null {
  if (!/^[a-zA-Z_:][a-zA-Z0-9_.:-]*$/.test(attribute)) return 'is not an attribute name';
  const lower = attribute.toLowerCase();
  // A few names are unsafe whatever category they fall in, and are named
  // explicitly so the refusal *says why* rather than only "not vetted".
  if (lower.startsWith('on')) return 'is an event handler';
  // `is` is the other door into the custom-element upgrade path: an ordinary
  // `<p is="reader-beacon">` becomes whatever the reader registered.
  if (lower === 'is') return 'names a customized built-in, which a reader document could upgrade and run';
  if (lower === 'style') return 'carries styling into the reader\'s own page';
  if (URL_BEARING.has(lower)) return 'names a URL, which the feed resolves from a fixed list it would not cover';
  /*
   * Positive admission — the completeness the deny-list above cannot give. An
   * attribute is added only if the engine has classified it inert; anything it
   * has not — a standards-defined fetching attribute like `attributionsrc`, or
   * whatever the platform adds next — fails closed rather than riding through on a
   * name nobody remembered to forbid.
   */
  if (!isInertExtensionAttribute(lower)) {
    return 'is not one of the attributes the feed has vetted as inert for syndication';
  }
  return null;
}

/**
 * The sanitiser options for one feed, as the base policy plus a project's
 * additions.
 *
 * **Additive only, and validated first.** The engine merges an extension onto
 * the base; it never lets one remove or weaken an entry, and it refuses outright
 * any element that can execute or fetch, any event-handler or `style` attribute,
 * and any attribute that names a URL. So a project's inert SVG geometry passes
 * and an `iframe` does not — and the refusal is an error at build time, not a
 * silently narrower feed.
 */
export function feedSanitiserPolicy(extension: FeedSanitiserExtension = {}, base?: URL) {
  const tags = [...BASE_TAGS];
  for (const tag of extension.tags ?? []) {
    const why = rejectTag(tag);
    if (why) {
      throw new Error(
        `feed sanitiser extension: <${tag}> ${why}, so it cannot be added to the feed allow-list.`,
      );
    }
    if (!tags.includes(tag)) tags.push(tag);
  }

  const attributes: Record<string, string[]> = {};
  for (const [tag, names] of Object.entries(BASE_ATTRIBUTES)) attributes[tag] = [...names];
  for (const [tag, names] of Object.entries(extension.attributes ?? {})) {
    if (tag !== '*') {
      const why = rejectTag(tag);
      if (why) {
        throw new Error(
          `feed sanitiser extension: <${tag}> ${why}, so no attribute can be allowed on it.`,
        );
      }
    }
    for (const name of names) {
      const why = rejectAttribute(name);
      if (why) {
        throw new Error(
          `feed sanitiser extension: \`${name}\` on <${tag}> ${why}, so it cannot be added to the feed allow-list.`,
        );
      }
    }
    const merged = attributes[tag] ?? [];
    attributes[tag] = [...merged, ...names.filter((name) => !merged.includes(name))];
  }

  /**
   * Exactly the `tag/attribute` pairs this consumer asked to add.
   *
   * Pairs, not names. Flattening them into one set of names let an addition on
   * one element reclassify the same name on another: `attributes: { svg:
   * ['title'] }` made the base policy's `<a title="Read f(x)">` a CSS value and
   * refused it. An extension widens what is allowed on the element it names, and
   * on nothing else.
   */
  const extensionAttributes = new Set(
    Object.entries(extension.attributes ?? {}).flatMap(([tag, names]) =>
      names.map((name) => `${tag.toLowerCase()}/${name.toLowerCase()}`),
    ),
  );

  return {
    allowedTags: tags,
    allowedAttributes: attributes,
    /*
     * The value half of the boundary. The allow-list decides which attributes
     * may appear; this decides what they may say, and it runs over *every*
     * element rather than the ones an author remembered — an extension widens
     * which names are legal, never what a value is allowed to reach.
     *
     * It throws rather than stripping. A silently removed paint server is a
     * diagram that renders differently in the feed than on the page, with
     * nothing to say so; the build stopping names the attribute and the post.
     */
    transformTags: {
      '*': (tagName: string, attribs: Record<string, string>) => {
        /*
         * Absolutising happens here, on parsed attributes, rather than in a
         * second pass over the serialised string. A pattern looking for a `src="`
         * suffix found it inside a consumer's `data-src` and rewrote that one,
         * leaving the real `src` after it relative — and a relative URL in a
         * feed is resolved against the reader's own page. One parsed pass has no
         * suffix to confuse.
         *
         * The base is the post's own URL, not the site root: a footnote
         * reference is `#user-content-fn-1`, and resolving that against the root
         * sends every footnote in every syndicated post to the home page.
         */
        if (base) {
          for (const [tag, attribute] of URL_ATTRIBUTES) {
            if (tagName.toLowerCase() !== tag) continue;
            const value = attribs[attribute];
            if (typeof value !== 'string') continue;
            try {
              attribs[attribute] = new URL(value, base).href;
            } catch {
              // Left as written: an unresolvable value is not made worse by
              // guessing, and the same-origin check refuses it by name next.
            }
          }
        }

        /*
         * The safe grammar is applied to every attribute a *consumer's
         * extension* introduced, and to those only. That is the whole unknown
         * surface: the base allow-list holds no CSS-valued attribute, and its
         * URL-bearing ones (`a[href]`, `img[src]`) are governed by the
         * sanitiser's own scheme rules, the absolutising above, and the
         * same-origin check after it. Deciding instead *which* extension
         * attributes are CSS-valued is a guess, and the guess missed
         * `shape-inside`.
         */
        for (const [name, value] of Object.entries(attribs)) {
          const lower = name.toLowerCase();
          const added =
            extensionAttributes.has(`${tagName.toLowerCase()}/${lower}`) || extensionAttributes.has(`*/${lower}`);
          if (!added) continue;
          const why = unsafeCssValue(value, PRESENTATION_ATTRIBUTES.has(lower));
          if (why) {
            throw new Error(
              `feed item: \`${name}="${value}"\` on <${tagName}> ${why} — a feed makes no third-party ` +
                'request. Reference it from within the document, or drop the attribute.',
            );
          }
        }
        return { tagName, attribs };
      },
    },
    /*
     * The scheme allow-list, **stated rather than inherited**. sanitize-html
     * enforces schemes on the URL-bearing attributes the base admits (`a[href]`,
     * `img[src]`), and that enforcement is the whole defence that a
     * `javascript:`, `data:`, or `vbscript:` link cannot execute in a
     * subscriber's reader — clause **P1** of the property in
     * `docs/SPECS.md`. Until now the policy set no `allowedSchemes` and
     * the guarantee rode on sanitize-html's *default* set, so the most
     * load-bearing guard in the file was the one thing it never said. It is
     * pinned here to that same default set — `http`/`https` plus the inert
     * `mailto`/`tel`/`ftp` a post may legitimately link — so it changes no
     * shipped byte; what changes is that a library-default shift, or a stray
     * option added later, can no longer widen it without editing this line.
     */
    allowedSchemes: ['http', 'https', 'ftp', 'mailto', 'tel'],
    // `srcset` is dropped on purpose: the candidates are relative to this site
    // and a feed reader resolves them against its own page. One absolute `src`
    // is the honest thing to send.
    disallowedTagsMode: 'discard' as const,
    parser: {
      /*
       * SVG attribute names are case-sensitive and several of the ones that
       * matter are camelCase. The parser lowercases attribute names by default,
       * which turned `viewBox` into `viewbox` — and a feed is XML, so a reader
       * that parses an item strictly gets an SVG with no viewBox at all and
       * renders it at the wrong size or not at all. A browser's HTML parser
       * repairs the case and hid this completely on the page.
       */
      lowerCaseAttributeNames: false,
    },
  };
}

/**
 * Attributes a reader *fetches* without being asked, as opposed to ones it
 * follows when a person clicks. The distinction is the whole rule below.
 */
const FETCHING_ATTRIBUTES: [tag: string, attribute: string][] = [['img', 'src']];

/**
 * Refuse to publish an item that fetches from somewhere else.
 *
 * "No third-party origin" is an engine-owned posture, and until now it was held
 * only by what the allow-list *omits* — which says nothing about the values of
 * the attributes it admits. An `<img src="https://tracker.invalid/pixel.gif">`
 * in a post is a request every subscriber's reader makes on opening the item,
 * to a party that learns they read it. Protocol-relative `//host/x` is the same
 * request wearing a relative URL, and `absolutise` has already resolved it by
 * the time this runs, so both arrive here as absolute and are judged the same.
 *
 * Only fetching attributes. An `<a href>` to another site is a link a person
 * chooses to follow, which is how prose cites anything; refusing those would
 * make the feed a worse copy of the post rather than a safer one.
 */
export function assertSameOriginFetches(html: string, origin: URL, slug: string): void {
  for (const element of parseElements(html)) {
    for (const [tag, attribute] of FETCHING_ATTRIBUTES) {
      if (element.tag.toLowerCase() !== tag) continue;
      /*
       * The element's own attribute, by name. Matched as a substring, a
       * consumer-permitted `data-src` shielded the real `src` that followed it:
       * the pattern found the suffix in the earlier attribute, judged that one,
       * and never reached the request a reader would actually make.
       */
      const value = element.attribs[attribute];
      if (typeof value !== 'string') continue;

      let resolved: URL;
      try {
        resolved = new URL(value, origin);
      } catch {
        throw new Error(
          `posts/${slug}: <${tag} ${attribute}="${value}"> is not a URL this feed can resolve, so what a ` +
            'reader would request cannot be checked.',
        );
      }
      if (resolved.origin !== origin.origin) {
        throw new Error(
          `posts/${slug}: <${tag} ${attribute}="${value}"> would make every reader of this item fetch from ` +
            `${resolved.origin}. A feed makes no third-party request; publish the file from this site instead.`,
        );
      }
    }
  }
}

/**
 * Refuse to publish an item whose components did not survive the trip.
 *
 * This is where the registry stops being documentation. A component that
 * rendered stamps its name (`data-component`), so the feed can ask two questions
 * it could not otherwise answer about its own output: is every component here
 * one this project knows how to degrade, and did each one's content survive
 * sanitising?
 *
 * It throws, which fails the build. A consuming project's own checks should
 * state the same rule again from the other side — over the built feed and the
 * posts' imports — because one of the two will eventually be wrong, and neither
 * failure announces itself.
 */
export function assertComponentsSurvived({
  rendered,
  sanitised,
  slug,
  registry,
}: {
  /** What the project rendered, before sanitising: the inventory of what must survive. */
  rendered: string;
  /** What the feed will carry. */
  sanitised: string;
  slug: string;
  registry: ComponentRegistry;
}): void {
  /*
   * The inventory is taken from the *rendered* item, not the sanitised one, and
   * that ordering is the whole point. Asking the sanitised output which
   * components are in it lets the sanitiser answer "none" — an element the
   * allow-list rejects is discarded with the marker on it, so the component that
   * vanished most completely is the one that raises no question at all. This is
   * the failure mode the marker was introduced to catch, reappearing one step
   * later.
   */
  const expected = componentRegions(rendered);
  const survivors = componentRegions(sanitised);

  for (const name of new Set(expected.map((region) => region.name))) {
    const fallback = registry[name];
    if (!fallback) {
      throw new Error(
        `posts/${slug}: <${name}> is not registered in the component registry, so no ` +
          'surface that cannot run it knows what it means.',
      );
    }

    /*
     * Instances, not names. Keyed by name, a post with two diagrams where one is
     * emptied passes on the other one's markup — the check answers "did any
     * survive" when the question is "did each". Two of a component is ordinary;
     * one of them silently missing is the failure this whole mechanism exists
     * to refuse.
     */
    const want = expected.filter((region) => region.name === name).length;
    const got = survivors.filter((region) => region.name === name);
    if (got.length !== want) {
      throw new Error(
        `posts/${slug}: <${name}> rendered ${want} time(s) but ${got.length} survived into the feed — ` +
          'the sanitiser discarded the element a marker was on, and the item would ship with a hole in it.',
      );
    }

    /*
     * Within its own region, not anywhere in the item. A `<svg>` somewhere else
     * on the page is not evidence that *this* diagram rendered one, and the
     * whole-item search said it was.
     */
    const inside = parseElements(sanitised);
    for (const region of got) {
      /*
       * A component's own markup ends where a nested component's begins. A
       * diagram inside a figure is the *figure's* content but it is the
       * *diagram's* evidence, and counting it for both let a component whose own
       * render was discarded pass on its child's — the surviving element was
       * inside the parent's region, so the region search found it.
       */
      const children = survivors.filter(
        (other) => other !== region && other.start >= region.start && other.end <= region.end,
      );
      const owned = (element: ParsedElement): boolean =>
        element.start >= region.start &&
        element.end <= region.end &&
        !children.some((child) => element.start >= child.start && element.end <= child.end);

      /*
       * An element, not a prefix. `includes('<p')` accepted a `<pre>` — the
       * required evidence and something that merely starts like it are not the
       * same claim.
       */
      const present = inside.some(
        (element) => owned(element) && element.tag.toLowerCase() === fallback.feedElement.toLowerCase(),
      );
      if (!present) {
        throw new Error(
          `posts/${slug}: <${name}> rendered but its <${fallback.feedElement}> is not inside it in the feed — ` +
            'the sanitiser removed the render, and the item would ship with a hole in it.',
        );
      }
    }
  }
}

/*
 * ---------------------------------------------------------------------------
 * The inert-base invariant
 * ---------------------------------------------------------------------------
 */

/**
 * The URL-bearing attributes the base allow-list sanctions, and whether a reader
 * *fetches* each one or only *follows* it. The list is the base's whole traffic
 * with the outside: `a[href]` a person clicks, `img[src]` every reader requests.
 */
const SANCTIONED_URL_ATTRIBUTES: { tag: string; attribute: string; fetches: boolean }[] = [
  { tag: 'a', attribute: 'href', fetches: false },
  { tag: 'img', attribute: 'src', fetches: true },
];

/**
 * Base `tag/attribute` pairs whose name collides with a CSS presentation
 * attribute but is *not* CSS in that element's grammar, so it cannot carry a
 * `url()` or a function.
 *
 * `<math display="block|inline">` is MathML's enumerated attribute, not the CSS
 * `display` property — the value is a keyword a browser never parses as a
 * stylesheet. Sanctioning the pair by name keeps the presentation-attribute check
 * below from a false positive on it, without weakening the check for any element
 * where the same name *is* CSS.
 */
const SANCTIONED_NON_CSS_BASE = new Set(['math/display']);

/**
 * The base's own inert attribute names — those that neither name a resource nor
 * are parsed as CSS. Every base attribute must be classifiable, so this is the
 * positive counterpart of `INERT_STRUCTURAL_ATTRIBUTES` for the plain HTML/MathML
 * the base allows (`img[alt]`, `th[scope]`, `code[class]`, `ol[start]`,
 * `annotation[encoding]`, `*[id]`, …), plus the ordinary global inert attributes.
 * A name missing here that a future base edit adds fails the invariant below,
 * which is the forcing function: every base attribute is consciously classified.
 */
const BASE_INERT_ATTRIBUTES = new Set([
  'alt', 'title', 'width', 'height', 'scope', 'colspan', 'rowspan',
  'class', 'start', 'encoding', 'id', 'xmlns', 'lang', 'dir', 'translate',
]);

/** Whether a base attribute name is positively classified inert (not URL, not CSS). */
function isInertBaseAttribute(lower: string): boolean {
  if (lower === 'role' || /^aria-[a-z]+$/.test(lower)) return true;
  if (/^data-[a-z0-9-]*$/.test(lower)) return true;
  return BASE_INERT_ATTRIBUTES.has(lower);
}

/**
 * Assert the base allow-list is inert *by construction* — by **positively
 * classifying every base attribute**, never by its absence from a deny-list.
 *
 * Later passes each rely on an explicit invariant about the base: the value
 * guard runs on extension attributes only, because the base holds nothing a
 * browser parses as CSS; the absolutiser rewrites a fixed `URL_ATTRIBUTES`
 * list; the same-origin check reads a fixed `FETCHING_ATTRIBUTES` list. Every
 * base attribute must therefore fall in a *positive* class: a wired URL
 * attribute (`a[href]`/`img[src]`), a pair sanctioned as non-CSS
 * (`math[display]`), or a name the engine has classified inert
 * (`isInertBaseAttribute`). Anything else — such as a fetching attribute like
 * `img[attributionsrc]` — fails closed at build time.
 * `attributionsrc`, `poster`, `fill` — stops the build, naming itself.
 *
 * Run once when the module loads rather than in a test that might not be, it is
 * the **stop condition** for the base half of the feed-sanitiser property (see
 * "The feed-sanitiser boundary" in `docs/SPECS.md`): the base is safe
 * not because no counterexample is left to find, but because every way a base
 * attribute could act is a *closed positive class*, each wired to a pass that
 * resolves it or refused outright.
 */
export function assertInertBaseAllowList(baseAttributes: Record<string, string[]>): void {
  const sanctioned = new Set(SANCTIONED_URL_ATTRIBUTES.map(({ tag, attribute }) => `${tag}/${attribute}`));

  // Every base attribute falls in exactly one positive class, or it fails closed.
  for (const [tag, names] of Object.entries(baseAttributes)) {
    for (const name of names) {
      const lower = name.toLowerCase();
      const pair = `${tag.toLowerCase()}/${lower}`;
      // A wired URL attribute: the absolutiser and same-origin check resolve it
      // (verified below). A pair sanctioned as non-CSS despite a CSS-looking name.
      if (sanctioned.has(pair) || SANCTIONED_NON_CSS_BASE.has(pair)) continue;
      // A browser parses it as CSS: refused, because the value guard runs on
      // extension attributes only and would never see a base `url()` or function.
      if (PRESENTATION_ATTRIBUTES.has(lower)) {
        throw new Error(
          `feed sanitiser: the base allow-list admits \`${name}\` on <${tag}>, which a browser parses as CSS, so ` +
            'its value could name a resource or call a function — and the value guard runs only on extension ' +
            'attributes, never the base. Guard the base value, or sanction the pair as non-CSS in this element.',
        );
      }
      // Positively inert — not URL, not CSS. Anything the engine has not so
      // classified (a fetching attribute like `attributionsrc` a deny-list would
      // miss, or simply an unclassified name) fails closed here.
      if (isInertBaseAttribute(lower)) continue;
      throw new Error(
        `feed sanitiser: the base allow-list admits \`${name}\` on <${tag}>, which the engine has not classified ` +
          'inert — it is neither a wired URL attribute (a[href], img[src]) nor a known inert name, so it could ' +
          'name a resource or act in a reader with no downstream guard. Classify it inert and add it to ' +
          'BASE_INERT_ATTRIBUTES, or wire it to the URL guards.',
      );
    }
  }

  // 2. Each sanctioned attribute is actually covered: every one is absolutised,
  //    and every fetching one is same-origin-checked. This catches the coverage
  //    drifting *behind* the base rather than ahead of it.
  const absolutised = new Set(URL_ATTRIBUTES.map(([tag, attribute]) => `${tag}/${attribute}`));
  const sameOrigin = new Set(FETCHING_ATTRIBUTES.map(([tag, attribute]) => `${tag}/${attribute}`));
  for (const { tag, attribute, fetches } of SANCTIONED_URL_ATTRIBUTES) {
    const pair = `${tag}/${attribute}`;
    if (!absolutised.has(pair)) {
      throw new Error(
        `feed sanitiser: <${tag} ${attribute}> is URL-bearing but is not in URL_ATTRIBUTES, so it would leave ` +
          'a feed item relative and resolve against the reader\'s own page.',
      );
    }
    if (fetches && !sameOrigin.has(pair)) {
      throw new Error(
        `feed sanitiser: <${tag} ${attribute}> is fetched by a reader but is not in FETCHING_ATTRIBUTES, so a ` +
          'third-party value would ship unchecked.',
      );
    }
  }
}

// Run once, at module load: the invariant is a precondition of the policy this
// module exports, not an optional check.
assertInertBaseAllowList(BASE_ATTRIBUTES);
