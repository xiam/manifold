/**
 * The **verify** division of the reusable publishing engine.
 *
 * The engine-owned assertions a consuming project runs over its own built
 * output. Which assertions those are — and which belong to a project's taste or
 * release policy instead — is settled in "Check classification" in
 * `docs/SPECS.md`.
 *
 * **These return findings; they do not report them.** A checker owns how a
 * failure is printed, grouped, exited on, and whether it is fatal — that is
 * presentation and policy, and a project's own. What the engine owns is whether
 * the thing is true. Returning a list rather than calling a reporter is what
 * lets one consumer fail its build on a finding, another collect findings across
 * surfaces, and a third render them in whatever shape its CI reads, all from the
 * same rule.
 *
 * That is also why nothing here reads the filesystem or a URL. A finding is
 * derived from bytes the caller already has, so these run identically over a
 * built directory, a fixture, or an HTTP response body.
 */

import { Parser } from 'htmlparser2';

// Types only: the document checks below take the catalog and a navigation as
// data, so this adds no runtime edge from verification to the core.
import type {
  CatalogDocument,
  DocumentCatalog,
  DocumentIdentity,
  Navigation,
  NavigationItem,
  PublishedDocument,
} from './content.js';

/** One failed assertion: which rule, about what, and why it failed. */
export type Finding = {
  /** The guideline this belongs to, so a checker can group by rule. */
  guideline: string;
  /** What the finding is about — a page, a path, a surface. */
  where: string;
  /** Why it failed, in a sentence a reader can act on. */
  detail: string;
};

/**
 * Drafts must not reach any generated surface.
 *
 * The filter is applied per surface by the engine's content division and
 * duplicated on purpose; this is the assertion from the other side, over what a
 * build actually emitted. Both halves exist because the failure is silence: a
 * draft that leaks does not announce itself, it simply appears.
 */
export function draftLeaks(text: string, where: string, draftSlugs: readonly string[]): Finding[] {
  return draftSlugs
    .filter((slug) => text.includes(slug))
    .map((slug) => ({
      guideline: 'Draft exclusion',
      where,
      detail: `contains draft slug "${slug}" — drafts must not reach any generated surface`,
    }));
}

/**
 * A draft leaks by **existing**, not only by being mentioned.
 *
 * `posts/<slug>.md` publishes a draft in full while containing no reference to
 * its own slug, so scanning contents alone would never see it. Path segments are
 * compared whole, and a slug may carry directories of its own (`series/secret`),
 * so its segments are matched as a contiguous run — which is what keeps a
 * published `notes-on-drafts` from being mistaken for a draft named `drafts`.
 */
export function draftFileEmitted(path: string, draftSlugs: readonly string[]): Finding[] {
  const segments = path.split(/[/\\]/);
  segments[segments.length - 1] = (segments.at(-1) ?? '').replace(/\.[^.]+$/, '');

  const found: Finding[] = [];
  for (const slug of draftSlugs) {
    const wanted = slug.split('/');
    for (let i = 0; i + wanted.length <= segments.length; i++) {
      if (wanted.every((part, j) => segments[i + j] === part)) {
        found.push({
          guideline: 'Draft exclusion',
          where: path,
          detail: `is a built surface for draft post "${slug}" — drafts must not be generated at all`,
        });
        break;
      }
    }
  }
  return found;
}

/**
 * A content licence, identified by the deed URL a reader and a machine act on.
 *
 * Which licence a project grants is the project's own decision — this site's is
 * CC BY 4.0, and that identity check stays with the site. What the engine owns
 * is whether every surface that should carry the terms actually does, given
 * whatever licence the caller supplies.
 */
export type Licence = {
  /** The name as every surface prints it, e.g. `CC BY 4.0`. */
  name: string;
  /** The deed URL — what `rel="license"` points at and a reader opens. */
  deed: string;
};

// ---------------------------------------------------------------------------
// The bytes a licence finding is read over.
//
// Lightweight scanners the verify assertions share: a tag/attribute reader and
// an entity decoder, regex rather than a full parser so a finding derived here
// matches the one the site checker derives byte for byte. They stay
// engine-internal — the public verify surface is finding-functions, not parsers.
// The site checker still carries its own copies for the assertions not yet moved
// behind this division; each migration retires one more of them, the same
// purposeful duplication the draft filter above carries.
// ---------------------------------------------------------------------------

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', sol: '/', colon: ':', semi: ';',
  quest: '?', num: '#', equals: '=', lpar: '(', rpar: ')', period: '.', comma: ',',
  commat: '@', lowbar: '_', hyphen: '-', plus: '+', excl: '!', ast: '*', dollar: '$',
  percnt: '%', tilde: '~', grave: '`', bsol: '\\', verbar: '|', nbsp: ' ',
  Tab: '\t', NewLine: '\n',
};

/**
 * Entity-decode a value. The trailing semicolon is optional on numeric
 * references and required here on named ones — a browser decodes `&#x3a`
 * without it, which is how a `src="https&#x3a//tracker.example/x"` reads as a
 * relative path yet still reaches the network.
 */
function decodeEntities(value: string): string {
  return value.replace(
    /&(#[xX][0-9a-fA-F]+|#[0-9]+);?|&([a-zA-Z][a-zA-Z0-9]*);/g,
    (whole: string, numeric?: string, named?: string) => {
      if (numeric) {
        const hex = numeric[1] === 'x' || numeric[1] === 'X';
        const code = parseInt(hex ? numeric.slice(2) : numeric.slice(1), hex ? 16 : 10);
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      }
      return named != null && Object.hasOwn(NAMED_ENTITIES, named) ? NAMED_ENTITIES[named] : whole;
    },
  );
}

/** Yield `{ name, attrs, raw }` for every real tag. A quoted `>` inside a value is respected. */
function* tags(markup: string): Generator<{ name: string; attrs: string; raw: string }> {
  const re = /<([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  for (const m of markup.matchAll(re)) yield { name: m[1].toLowerCase(), attrs: m[2], raw: m[0] };
}

/** Yield `{ name, value }` for every attribute, quoted or not. */
function* attributes(attrString: string): Generator<{ name: string; value: string | null }> {
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of attrString.matchAll(re)) {
    const raw = m[2] ?? m[3] ?? m[4] ?? null;
    yield { name: m[1].toLowerCase(), value: raw === null ? null : decodeEntities(raw) };
  }
}

/**
 * Elements whose contents a reader never receives, even though the bytes ship.
 *
 * `<head>` is here for its genuine content — `title`, `meta`, `link`, and the
 * rest of HEAD_CONTENT below. It does **not** suppress an `<a>` written between
 * `<head>` and `</head>`, and must not: HTML relocates an `<a>` out of head
 * (confirmed against an HTML5 tree parser — head ends up empty and the anchor
 * lands in body), so a browser renders it and a reader receives it. An earlier
 * draft asserted the opposite, which was a textual reading of markup the
 * browser rearranges.
 */
const NON_RENDERED = new Set([
  // Contents withheld by what the element is.
  'template',
  'head',
  // Raw-text and escapable-raw-text elements. Inside these, `<a …>` is *text*,
  // not an anchor — an HTML5 tree parse produces no anchor node at all, so no
  // reader can follow it. Found as a family rather than one at a time: a review
  // caught `<noframes>`, and sweeping every raw-text element against an HTML5
  // tree parser found six more leaking identically. Fixing the instance would
  // have left the class.
  'script',
  'style',
  'noscript',
  'title',
  'textarea',
  'xmp',
  'noembed',
  'noframes',
  'iframe',
  'plaintext',
]);

/**
 * What may appear in `<head>` — the list HTML uses to decide where `<head>` ends.
 *
 * HTML lets a document omit both `</head>` and `<body>`: the head ends at the
 * first element that cannot be in it, and that element begins the body. A parser
 * that waits for an explicit `</head>` treats the whole rest of such a document
 * as head, which would blank a perfectly rendered deed link.
 */
const HEAD_CONTENT = new Set([
  'base',
  'basefont',
  'bgsound',
  'link',
  'meta',
  'noframes',
  'noscript',
  'script',
  'style',
  'template',
  'title',
]);

/**
 * Markup with every region a reader never sees blanked out, **by parser source
 * range**.
 *
 * Licence evidence is only evidence if someone receives it. A deed link inside
 * `<!-- … -->` or `<template>` satisfied the old search while offering nothing
 * to anyone — the assertion's own message says prose naming a licence without
 * linking it "is a claim rather than an offer", which is precisely the state it
 * used to admit.
 *
 * **Ranges, never a regex.** Cutting these regions by pattern is the defect this
 * fixes, one layer down: a `>` inside an attribute value ends a region early and
 * the excision silently stops matching the document. `render.ts` learned the
 * same lesson across three review rounds — asking a structural question with a
 * substring test — and this uses its parser for the same reason.
 *
 * Blanked to spaces rather than deleted, so every offset in the returned string
 * still refers to the same byte of the input, and so two tokens either side of a
 * cut region cannot be glued into one.
 *
 * ## Scope: an editorial check, not a security boundary
 *
 * **This models the contexts a publication actually produces by mistake, not
 * the whole of HTML tree construction**, and the difference is deliberate.
 *
 * Covered: comments, `<template>`, `<head>` and its implicit transition to
 * `<body>`, the raw-text family in `NON_RENDERED`, and self-closing syntax on
 * non-void elements.
 *
 * **Not covered: insertion modes that discard the anchor token.** A deed link
 * inside `<select>` or a `<frameset>` document produces no anchor node in an
 * HTML5 tree parse, yet passes here. There are roughly twenty-three insertion
 * modes and a long tail of token-discarding rules; enumerating them is
 * approximating a tree constructor with a list, and three review rounds each
 * found another member of that tail. Closing the gap properly means parsing
 * with a reference HTML5 parser, which is a dependency this package is not
 * taking on for the sake of markup nobody writes by accident.
 *
 * The distinction that makes that acceptable: this assertion exists to catch a
 * publication whose licence link was **left somewhere it does not render** — in
 * a comment during editing, inside a component's `<template>`. It is a check a
 * project runs over **its own build**. It is not a defence against markup
 * written to defeat it, and a consumer who needs that should parse their output
 * with a tree parser and assert over the tree.
 */
function renderedMarkup(markup: string): string {
  const cut = new Uint8Array(markup.length);
  const open: { tag: string; start: number }[] = [];
  const parser: Parser = new Parser(
    {
      onopentag(tag) {
        // HTML's implicit head-to-body transition: the head ends at the first
        // element that cannot be in it, whether or not `</head>` was written.
        // Cut up to this tag's start, so this element and everything after it
        // counts as rendered.
        if (!HEAD_CONTENT.has(tag) && tag !== 'head') {
          for (let i = open.length - 1; i >= 0; i -= 1) {
            if (open[i].tag !== 'head') continue;
            cut.fill(1, open[i].start, parser.startIndex);
            open.splice(i, 1);
            break;
          }
        }
        if (NON_RENDERED.has(tag)) open.push({ tag, start: parser.startIndex });
      },
      onclosetag(tag) {
        if (!NON_RENDERED.has(tag)) return;
        // Match the most recent unclosed open of this tag, so `<head>` wrapping
        // a `<script>` cuts both rather than mispairing them. Written as a
        // reverse scan rather than `findLastIndex`, which would need the whole
        // package's `lib` moved to es2023 for one call.
        let index = -1;
        for (let i = open.length - 1; i >= 0; i -= 1) {
          if (open[i].tag === tag) {
            index = i;
            break;
          }
        }
        if (index === -1) return;
        const [entry] = open.splice(index, 1);
        cut.fill(1, entry.start, Math.min(parser.endIndex + 1, markup.length));
      },
      oncomment() {
        cut.fill(1, parser.startIndex, Math.min(parser.endIndex + 1, markup.length));
      },
    },
    // NOT `recognizeSelfClosing`. HTML ignores the self-closing slash on
    // non-void elements, so `<template/>` opens a template that runs on — and a
    // deed link after it is inside template content, which no reader receives.
    // Honouring the slash here would close the region early and accept exactly
    // the false evidence this function exists to reject. (render.ts sets the
    // option deliberately for a different job; copying it here was wrong.)
    {},
  );
  parser.write(markup);
  parser.end();
  // An unclosed non-rendered element runs to the end of the document: a
  // `<template>` a build never closed still renders nothing after it.
  for (const entry of open) cut.fill(1, entry.start, markup.length);

  if (!cut.includes(1)) return markup;
  let out = '';
  for (let i = 0; i < markup.length; i += 1) out += cut[i] ? ' ' : markup[i];
  return out;
}

/**
 * Entity-decoded, whitespace-collapsed text, so a licence name broken across a
 * line or typeset with a non-breaking space is still found. `CC&nbsp;BY&nbsp;4.0`
 * renders as the name and would defeat a naive `includes`.
 */
function flatText(html: string): string {
  return decodeEntities(html.replace(/&nbsp;|&#160;|&#xa0;/gi, ' ')).replace(/[\s ]+/g, ' ');
}

/**
 * A character a URL token may **begin after**: whitespace, the quotes and angle
 * brackets that wrap one, an opening bracket, or a comma. It is the right-edge
 * terminator set plus the opening `([{` — a URL ends *before* a closing bracket
 * but may start right after an opening one, so `(https://…/by/4.0/)` is the deed
 * wrapped in parentheses, not glued to a preceding token.
 */
const URL_LEFT_BOUNDARY = /[\s<>"'`()[\]{},]/;

/**
 * Whether `text` carries `url` as a **whole** URL token — bounded on both ends,
 * and tolerating the punctuation that ends a sentence.
 *
 * A token both begins and ends at a boundary (or the edge of the text). Only the
 * right edge would admit the deed glued to a longer token:
 * `…/by/4.0/legalcode` and `…/by/4.0//not-the-deed` run past it on the right,
 * while `prefixhttps://…/by/4.0/` and `…?next=https://…/by/4.0/` run into it on
 * the left — each is a different document that happens to contain the deed's
 * characters. The deed is carried only when the character before it is a left
 * boundary or the start of the text, and the run of URL characters after it is
 * empty or nothing but trailing `.,;:`. An empty `url` is no URL any text can
 * carry, and returning `false` also keeps the scan total.
 */
function carriesUrl(text: string, url: string): boolean {
  if (url === '') return false;
  for (let at = text.indexOf(url); at >= 0; at = text.indexOf(url, at + 1)) {
    if (at !== 0 && !URL_LEFT_BOUNDARY.test(text[at - 1] ?? '')) continue;
    const run = /^[^\s<>"'`)\]},]*/.exec(text.slice(at + url.length))?.[0] ?? '';
    if (/^[.,;:]*$/.test(run)) return true;
  }
  return false;
}

/**
 * Every rendered page states the terms and links the deed.
 *
 * `rel="license"` is the point of the link rather than decoration: it lets
 * something reading the markup take the terms from the page instead of parsing
 * an English sentence for them.
 *
 * Evidence only counts where a reader receives it: a deed link inside a
 * comment, a `<template>`, or any raw-text element is not an offer. See
 * `renderedMarkup` for exactly which contexts are modelled and — importantly —
 * **which are not**. This is an editorial check over a project's own build, not
 * a defence against markup written to defeat it.
 */
export function pageStatesLicence(
  surface: { markup: string; text: string },
  page: string,
  licence: Licence,
): Finding[] {
  const findings: Finding[] = [];
  if (!flatText(surface.text).includes(licence.name)) {
    findings.push({
      guideline: 'Openness',
      where: page,
      detail:
        `does not name the content licence (${licence.name}) — every page carries the footer, so a page ` +
        'without it is a page whose reader was never told the terms',
    });
  }

  // Only evidence a reader receives counts. A deed link inside a comment,
  // `<template>`, `<script>`, `<style>` or `<noscript>` is markup that shipped
  // and rendered nothing. One written between `<head>` and `</head>` does NOT
  // qualify — HTML moves it into the body, so a reader does receive it.
  for (const tag of tags(renderedMarkup(surface.markup))) {
    if (tag.name !== 'a') continue;
    let rel: string | null = null;
    let href: string | null = null;
    for (const attribute of attributes(tag.attrs)) {
      if (attribute.name === 'rel') rel = attribute.value;
      if (attribute.name === 'href') href = attribute.value;
    }
    if (rel == null || href == null) continue;
    if (!rel.split(/\s+/).includes('license')) continue;
    if (decodeEntities(href) === licence.deed) return findings;
  }

  findings.push({
    guideline: 'Openness',
    where: page,
    detail:
      `has no \`rel="license"\` link to ${licence.deed} — the deed is what a machine reads, and prose ` +
      'naming a licence without linking it is a claim rather than an offer',
  });
  return findings;
}

/** A text surface that leaves the site carries the terms with it. */
export function textStatesLicence(text: string, page: string, licence: Licence, why: string): Finding[] {
  const findings: Finding[] = [];
  const flat = flatText(text);
  if (!flat.includes(licence.name)) {
    findings.push({
      guideline: 'Openness',
      where: page,
      detail: `does not name the content licence (${licence.name}) — ${why}`,
    });
  }
  // Whole URL, not a prefix: a link to `…/4.0/legalcode` and nothing else
  // satisfied a plain `includes` while never offering the deed.
  if (!carriesUrl(flat, licence.deed)) {
    findings.push({
      guideline: 'Openness',
      where: page,
      detail: `does not carry the deed URL ${licence.deed} — ${why}`,
    });
  }
  return findings;
}

/**
 * The **channel's own** `<copyright>` text, or `null` if the channel has none.
 *
 * Two things the previous regex could not distinguish, and both are the same
 * mistake — asking a structural question of a flat string:
 *
 * - **A commented-out `<copyright>` counted.** `<!-- <copyright>…</copyright> -->`
 *   matched, so a feed could have its terms removed and still pass. Parsed, a
 *   comment yields no element at all.
 * - **Any `<copyright>` anywhere counted**, including one inside an `<item>`.
 *   A feed reader looks at the channel's; an item's says nothing about the feed.
 *
 * `xmlMode` because this is XML, where `<copyright/>` is well-formed and tag
 * case is significant.
 */
function channelCopyright(xml: string): string | null {
  const path: string[] = [];
  let collecting = false;
  let captured: string | null = null;
  let buffer = '';
  const parser = new Parser(
    {
      onopentag(tag) {
        path.push(tag);
        // The channel's own child, not an item's, and not a nested namespace
        // element that happens to be called copyright. First one wins.
        if (captured === null && !collecting && tag === 'copyright' && path[path.length - 2] === 'channel') {
          collecting = true;
          buffer = '';
        }
      },
      ontext(chunk) {
        if (collecting) buffer += chunk;
      },
      onclosetag(tag) {
        if (collecting && tag === 'copyright') {
          captured = buffer;
          collecting = false;
        }
        path.pop();
      },
    },
    { xmlMode: true },
  );
  parser.write(xml);
  parser.end();
  // A `<copyright/>` or an unclosed one that collected nothing is still a
  // present-but-empty element; textStatesLicence then reports what it lacks.
  return captured ?? (collecting ? buffer : null);
}

/**
 * The feed states the terms in `<copyright>`, not merely somewhere in the XML.
 *
 * A feed reader shows nothing of the page an item came from, and this feed ships
 * whole posts — so an item is often the last copy of the writing anyone sees.
 * The channel's `<copyright>` is where a reader's software looks.
 */
export function feedStatesLicence(xml: string, page: string, licence: Licence): Finding[] {
  const copyright = channelCopyright(xml);
  if (copyright == null) {
    return [
      {
        guideline: 'Openness',
        where: page,
        detail:
          'has no <copyright> element — the feed carries whole posts, so it is the surface most likely to be ' +
          'the only copy a reader has',
      },
    ];
  }
  return textStatesLicence(copyright, page, licence, 'its <copyright> element is where a feed reader looks for terms');
}

// ---------------------------------------------------------------------------
// Document outputs and structured references.
//
// Checks over the publication catalog and a caller-supplied inventory of the
// files a build emitted. The caller lists the files (a directory walk, a
// fixture, a manifest); nothing here reads one. See "Document navigation and
// reference integrity" in docs/SPECS.md for exactly what is covered — and what
// is not: links written in prose, external link rot, and the internals of a
// consumer's components are not crawled. This is not a link checker.
// ---------------------------------------------------------------------------

/**
 * The files a build emitted, as paths relative to the build's root directory:
 * `guides/install/index.html`, `downloads/starter.zip`. A leading `/` or `./` is
 * ignored and `\` reads as `/`, so a Windows directory walk can be passed as is.
 * Names are compared after Unicode NFC normalization, because some file systems
 * report decomposed names; otherwise they are compared exactly, case included.
 */
export type OutputInventory = Iterable<string>;

/** A file name as the inventory comparison sees it. */
const inventoryName = (path: string): string => path.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '').normalize('NFC');

const inventorySet = (inventory: OutputInventory): Set<string> => new Set(Array.from(inventory, inventoryName));

/**
 * The file a canonical site-root-relative path names: percent-escapes decoded,
 * because a build writes the decoded name. Catalog paths are canonical, so the
 * decode cannot fail for them.
 */
const fileName = (path: string): string =>
  path.slice(1).split('/').map(decodeURIComponent).join('/').normalize('NFC');

/**
 * The files a build may write a page to — the same three-format rule the catalog
 * claims at admission ("A page also claims the files a build writes for it"):
 * `<path>/index.html` (Astro's `directory` format) or `<path>.html` (`file`;
 * `preserve` picks one of the two), and `index.html` for the root.
 */
function pageFiles(path: string): string[] {
  const base = fileName(path.endsWith('/') ? path.slice(0, -1) : path);
  return base === '' ? ['index.html'] : [`${base}/index.html`, `${base}.html`];
}

/** How an identity is shown in a finding: `collection/id`. Never a lookup key — ids may contain `/`. */
const identityOf = (d: DocumentIdentity): string => `${d.collection}/${d.id}`;
/** The lookup key for an identity: the exact pair, so `(a/b, c)` cannot alias `(a, b/c)`. */
const pairKey = (d: DocumentIdentity): string => JSON.stringify([d.collection, d.id]);

const either = (files: readonly string[]): string => files.map((f) => `"${f}"`).join(' or ');

/**
 * Every published document's page, every granted raw source of a published
 * document, and every local resource is in the build output.
 *
 * A page is present when either of the files a build may write it to is
 * present (`<path>/index.html` or `<path>.html`; the root's `index.html`). A
 * source and a local resource are exact files. External resources are links
 * and are not looked for. Drafts are `draftOutputsAbsent`'s concern.
 */
export function catalogOutputsEmitted<D extends PublishedDocument>(
  catalog: DocumentCatalog<D>,
  inventory: OutputInventory,
): Finding[] {
  const files = inventorySet(inventory);
  const findings: Finding[] = [];
  const missing = (where: string, detail: string) =>
    findings.push({ guideline: 'Reference integrity', where, detail });
  for (const { documents } of catalog.collections) {
    for (const entry of documents) {
      if (entry.document.draft === true) continue;
      const where = identityOf(entry.document);
      const page = pageFiles(entry.path);
      if (!page.some((f) => files.has(f))) {
        missing(where, `page "${entry.path}" was not emitted — expected ${either(page)} in the build output`);
      }
      if (entry.source && !files.has(fileName(entry.source.path))) {
        missing(
          where,
          `raw source "${entry.source.path}" was not emitted — expected "${fileName(entry.source.path)}" in the build output`,
        );
      }
    }
  }
  for (const resource of catalog.resources) {
    if (resource.kind !== 'local' || files.has(fileName(resource.path))) continue;
    missing(
      `resource ${JSON.stringify(resource.id)}`,
      `local file "${resource.path}" was not emitted — expected "${fileName(resource.path)}" in the build output`,
    );
  }
  return findings;
}

/**
 * No draft document's page or raw source was emitted, judged by the draft's
 * **exact resolved paths** from the catalog — never by a substring of its id —
 * so a published `/guides/secret-sauce/` is not mistaken for a draft at
 * `/guides/secret/`.
 *
 * A draft's page is reported under each of the files a build may write it to
 * (`<path>/index.html`, `<path>.html`, the root's `index.html`). Catalog
 * admission already refused every other catalog path with the same collision
 * key, so none of those files can legitimately belong to anything the catalog
 * knows. The older `draftFileEmitted` and `draftLeaks`, which match post slugs,
 * are unchanged.
 */
export function draftOutputsAbsent<D extends PublishedDocument>(
  catalog: DocumentCatalog<D>,
  inventory: OutputInventory,
): Finding[] {
  const files = inventorySet(inventory);
  const findings: Finding[] = [];
  for (const { documents } of catalog.collections) {
    for (const entry of documents) {
      if (entry.document.draft !== true) continue;
      const where = identityOf(entry.document);
      for (const file of pageFiles(entry.path)) {
        if (!files.has(file)) continue;
        findings.push({
          guideline: 'Draft exclusion',
          where: file,
          detail: `is the page of draft document "${where}" ("${entry.path}") — drafts must not be generated at all`,
        });
      }
      if (entry.source && files.has(fileName(entry.source.path))) {
        findings.push({
          guideline: 'Draft exclusion',
          where: fileName(entry.source.path),
          detail: `is the raw source of draft document "${where}" ("${entry.source.path}") — drafts must not be generated at all`,
        });
      }
    }
  }
  return findings;
}

/**
 * What a structured reference points at.
 *
 * - `document` — a catalog document by identity, optionally at a `fragment`
 *   (a rendered heading or element id, without the `#`).
 * - `resource` — an admitted static resource by id.
 * - `href` — a raw link a consumer stores in structured data (a frontmatter
 *   `related:` list, say): a site-root-relative path that carries the site
 *   prefix, with an optional `#fragment`; an absolute `https:` URL; or a
 *   document-relative href (`../other/`, `./file.pdf`, `#fragment`), which
 *   resolves against the reference's `from` page.
 */
export type ReferenceTarget =
  | { readonly kind: 'document'; readonly collection: string; readonly id: string; readonly fragment?: string }
  | { readonly kind: 'resource'; readonly id: string }
  | { readonly kind: 'href'; readonly href: string };

/**
 * One reference, and who made it — `source` becomes each finding's `where`.
 *
 * `source` is an opaque label and is never parsed. `from` names the page the
 * reference is written on, which a document-relative `href` resolves against:
 * a catalog document by identity (its page path), or a site-root-relative,
 * **prefix-free** page path such as `{ path: '/' }` for a landing page that is
 * not a catalog document. The site prefix is applied to either. A relative
 * `href` without `from` is a finding; site-root and absolute hrefs, and
 * `document` and `resource` targets, do not need it. A `from` that is given is
 * always validated: an unknown or draft document, or a malformed path, is a
 * finding on that reference.
 */
export type StructuredReference = {
  readonly source: string;
  readonly target: ReferenceTarget;
  readonly from?: DocumentIdentity | { readonly path: string };
};

export type ReferenceCheckOptions = {
  /** The files the build emitted. */
  readonly inventory: OutputInventory;
  /**
   * The ids a document's page rendered — its `render(entry)` heading slugs, plus
   * any other element ids the consumer knows of. Return `undefined` for a
   * document whose ids are not supplied, and fragments into it are not checked.
   */
  readonly renderedIds?: (document: DocumentIdentity) => Iterable<string> | undefined;
};

/**
 * A `from` page path, held to the catalog's own path rule and returned in its
 * canonical spelling. It mirrors `checkPath` in `content.ts` rather than
 * importing it, because verification imports no core module at runtime
 * (docs/SPECS.md, "Dependency direction").
 */
function sourcePagePath(raw: unknown, origin: URL): { problem: string } | { path: string } {
  if (typeof raw !== 'string') return { problem: `path ${JSON.stringify(raw)} is not a string` };
  const shown = JSON.stringify(raw);
  if (!raw.startsWith('/') || raw.startsWith('//')) {
    return { problem: `path ${shown} is not site-root-relative (it must start with exactly one "/")` };
  }
  if (raw.includes('?') || raw.includes('#')) return { problem: `path ${shown} carries a query or fragment` };
  if (/[\s\p{Cc}\\]/u.test(raw)) {
    return { problem: `path ${shown} contains whitespace, a control character, or a backslash` };
  }
  const trailing = raw.length > 1 && raw.endsWith('/');
  const inner = raw.slice(1, trailing ? -1 : undefined);
  const encoded: string[] = [];
  for (const segment of inner === '' ? [] : inner.split('/')) {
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
    try {
      encoded.push(encodeURIComponent(text));
    } catch {
      return { problem: `path ${shown} is not well-formed Unicode` };
    }
  }
  const path = '/' + encoded.join('/') + (trailing ? '/' : '');
  if (new URL(path, origin).pathname !== path) return { problem: `path ${shown} does not resolve to itself` };
  return { path };
}

/**
 * Whether `href` starts with a URL scheme (`https:`, `mailto:`, `a:`). The URL
 * standard never reads such a string as a relative reference, so it is an
 * absolute URL to judge — malformed or not — and never document-relative.
 * Classifying by whether `new URL(href)` succeeds would send `https://%` and
 * `https:#x` down the relative branch.
 */
const hasScheme = (href: string): boolean => /^[A-Za-z][A-Za-z0-9+.-]*:/.test(href);

/** A neutral base for reading how the URL parser serializes one path segment or fragment. */
const SPELLING_PROBE = new URL('https://spelling.invalid/');

/** The structured references a navigation makes, one per leaf, named by its place in the tree. */
export function navigationReferences<D extends PublishedDocument>(
  navigation: Navigation<D>,
  source = 'navigation',
): StructuredReference[] {
  const references: StructuredReference[] = [];
  const walk = (items: readonly NavigationItem<D>[], trail: readonly string[]) => {
    for (const item of items) {
      const at = [...trail, item.label];
      if (item.kind === 'group') walk(item.children, at);
      else if (item.kind === 'document') {
        const { collection, id } = item.entry.document;
        references.push({ source: at.join(' › '), target: { kind: 'document', collection, id } });
      } else references.push({ source: at.join(' › '), target: { kind: 'resource', id: item.resource.id } });
    }
  };
  walk(navigation.items, [source]);
  return references;
}

/**
 * Every structured reference resolves: to a published catalog document whose
 * page was emitted (and, when the caller supplies the page's rendered ids, to a
 * fragment that exists on it), to an admitted resource whose local file was
 * emitted, or — for an `href` — to an emitted local file or a syntactically
 * valid external `https:` URL.
 *
 * External URLs are **syntax-checked only**: canonical, `https:`, no
 * credentials. Manifold never fetches one, so link rot is out of scope.
 *
 * **One rule decides what an `href` is.** It must be an absolute http(s) URL
 * or a site-root-relative path, written exactly as the WHATWG URL parser
 * serializes it (`new URL(href)`, or `new URL(href, site)` for a path; an
 * absolute URL may omit its root `/`). Anything the parser would rewrite is
 * refused, naming the spelling the parser reads. The parsed origin then decides
 * local or external. A local href carries no query (not even an empty `?`) and,
 * like a catalog path, no escape of `/`, `?`, `#`, whitespace, a control
 * character or a backslash.
 *
 * **A document-relative href** (`other/`, `../other/`, `./file.pdf`,
 * `#fragment`) resolves against its reference's `from` page, at that page's
 * prefixed URL. Its written form is checked first, because the parser silently
 * rewrites it: no whitespace, control character, backslash or query, and every
 * segment and the fragment spelled as the parser serializes them (`./` and `../`
 * are resolved, not refused). Without `from` it is a finding. Findings show the
 * written href and the resolved path.
 *
 * **The site prefix** (`catalog.base`). Every local link, however written, must
 * land on the prefix or under it — `/my-site`, `/my-site/…` — and the prefix is
 * stripped before the prefix-free inventory lookup, because `dist/` holds no
 * prefix directory. A local link outside the prefix is a finding: a browser
 * would leave the site. At the root prefix nothing changes.
 *
 * A path that names a catalog page is checked as that document (drafts
 * included, so a link to a draft is reported), present in either output format.
 * A path that **names one of a page's output files** (`/a/index.html`,
 * `/a.html`) is still that document — draft and fragment checks apply — but
 * only that exact file counts: nothing redirects one build format to the other.
 * A path that names a granted source or local resource is checked as that exact
 * file. Any other path is present when the file itself, `<path>.html` or
 * `<path>/index.html` is (`<path>index.html` or `<path-without-slash>.html` for a
 * trailing slash), and its fragment cannot be checked.
 */
export function referenceTargetsResolve<D extends PublishedDocument>(
  catalog: DocumentCatalog<D>,
  references: Iterable<StructuredReference>,
  options: ReferenceCheckOptions,
): Finding[] {
  const files = inventorySet(options.inventory);
  const origin = new URL(catalog.origin);
  // Canonical by construction (normalizeBase); a hand-built catalog without one is at the root.
  const base = catalog.base ?? '/';
  /** A local pathname without the prefix, or undefined when it lies outside the prefix. */
  const withinPrefix = (pathname: string): string | undefined =>
    base === '/'
      ? pathname
      : pathname === base
        ? '/'
        : pathname.startsWith(`${base}/`)
          ? pathname.slice(base.length)
          : undefined;
  const byIdentity = new Map<string, CatalogDocument<D>>();
  /** Decoded page path without its trailing slash → document. */
  const byPage = new Map<string, CatalogDocument<D>>();
  /** Decoded output file of a page (`a/index.html`, `a.html`) → document. */
  const byPageFile = new Map<string, CatalogDocument<D>>();
  /** Decoded exact file → what it is. */
  const byFile = new Map<string, string>();
  for (const { documents } of catalog.collections) {
    for (const entry of documents) {
      const identity = identityOf(entry.document);
      byIdentity.set(pairKey(entry.document), entry);
      byPage.set(fileName(entry.path.endsWith('/') ? entry.path.slice(0, -1) : entry.path), entry);
      // A link may name one of the page's output files (`/a/index.html`).
      for (const file of pageFiles(entry.path)) byPageFile.set(file, entry);
      if (entry.source) byFile.set(fileName(entry.source.path), `raw source of document "${identity}"`);
    }
  }
  const resources = new Map(catalog.resources.map((r) => [r.id, r] as const));
  for (const r of catalog.resources) if (r.kind === 'local') byFile.set(fileName(r.path), `resource ${JSON.stringify(r.id)}`);

  const findings: Finding[] = [];
  const report = (where: string, detail: string) => findings.push({ guideline: 'Reference integrity', where, detail });

  /**
   * Check a resolved document target; `shown` is how the target is named in a
   * finding. `file`, when the link named one output file, is the only file that
   * counts as the page.
   */
  const checkDocument = (
    where: string,
    entry: CatalogDocument<D>,
    fragment: string | undefined,
    shown: string,
    file?: string,
  ) => {
    const identity = identityOf(entry.document);
    if (entry.document.draft === true) {
      report(where, `${shown} points at draft document "${identity}" — a draft is never published, so the link is dead`);
      return;
    }
    const page = file === undefined ? pageFiles(entry.path) : [file];
    if (!page.some((f) => files.has(f))) {
      report(where, `${shown}: page "${entry.path}" of "${identity}" was not emitted — expected ${either(page)}`);
    }
    if (fragment === undefined) return;
    if (fragment === '') {
      report(where, `${shown} has an empty fragment`);
      return;
    }
    const ids = options.renderedIds?.(entry.document);
    if (ids === undefined) return;
    if (!new Set(ids).has(fragment)) {
      report(where, `${shown}: "${identity}" rendered no element with id "${fragment}"`);
    }
  };

  /**
   * Check a local site-root-relative path, with its fragment (undefined when
   * there was no `#`). The path is already canonical — no whitespace, backslash
   * or dot segment survives the one rule above — so only escapes remain to judge.
   */
  const checkLocal = (where: string, path: string, fragment: string | undefined, shown: string) => {
    let segments: string[];
    try {
      segments = path.slice(1).split('/').map(decodeURIComponent);
    } catch {
      return report(where, `${shown} has a malformed percent-escape`);
    }
    // The catalog's own path rule: an escape may not smuggle in what the literal
    // form is refused for, and an escaped `/` would move the path's segments.
    if (segments.some((s) => /[/\\?#\s\p{Cc}]/u.test(s))) {
      return report(where, `${shown} percent-encodes a separator, query, fragment, whitespace, or control character`);
    }
    const decoded = segments.join('/').normalize('NFC');
    let wanted: string | undefined;
    if (fragment !== undefined) {
      try {
        wanted = decodeURIComponent(fragment);
      } catch {
        return report(where, `${shown} has a malformed percent-escape in its fragment`);
      }
    }
    const page = byPage.get(decoded.endsWith('/') ? decoded.slice(0, -1) : decoded);
    if (page) return checkDocument(where, page, wanted, shown);
    // A named output file is that exact file; `/a/index.html/` is not it.
    const pageFile = byPageFile.get(decoded);
    if (pageFile) return checkDocument(where, pageFile, wanted, shown, decoded);
    const file = byFile.get(decoded);
    if (file !== undefined) {
      if (!files.has(decoded)) report(where, `${shown}: ${file} was not emitted — expected "${decoded}"`);
      return;
    }
    const candidates = decoded.endsWith('/')
      ? [`${decoded}index.html`, `${decoded.slice(0, -1)}.html`]
      : decoded === ''
        ? ['index.html']
        : [decoded, `${decoded}.html`, `${decoded}/index.html`];
    if (!candidates.some((f) => files.has(f))) {
      report(where, `${shown} names nothing in the build output — expected ${either(candidates)}`);
    }
  };

  const outsidePrefix = (shown: string) =>
    `${shown} names a path outside the site prefix ${JSON.stringify(base)} — a browser would leave the site`;

  /**
   * Check a document-relative href. Its written spelling is judged before
   * resolution, because the parser silently normalises a backslash and
   * whitespace and reads `%2e` as a dot segment; `./` and `../` are intended and
   * resolved. The result is then a local link like any other: inside the
   * prefix, and present in the build.
   */
  const checkRelative = (where: string, href: string, hasFrom: boolean, page: URL | undefined) => {
    const written = `link ${JSON.stringify(href)}`;
    if (/[\s\p{Cc}\\]/u.test(href)) {
      return report(
        where,
        `${written} contains whitespace, a control character, or a backslash, which the URL parser silently rewrites`,
      );
    }
    const hash = href.indexOf('#');
    const pathPart = hash === -1 ? href : href.slice(0, hash);
    const fragment = hash === -1 ? undefined : href.slice(hash + 1);
    if (pathPart.includes('?')) return report(where, `${written} carries a query; a static page is selected by its path`);
    for (const segment of pathPart.split('/')) {
      if (segment === '.' || segment === '..') continue;
      const reads = new URL(`./${segment}`, SPELLING_PROBE).pathname.slice(1);
      if (reads !== segment) {
        const as = reads === '' ? 'a dot segment' : JSON.stringify(reads);
        return report(where, `${written} is not in canonical URL form — the URL parser reads ${JSON.stringify(segment)} as ${as}`);
      }
    }
    if (fragment) {
      const reads = new URL(`#${fragment}`, SPELLING_PROBE).hash.slice(1);
      if (reads !== fragment) {
        return report(
          where,
          `${written} is not in canonical URL form — the URL parser reads fragment ${JSON.stringify(fragment)} as ${JSON.stringify(reads)}`,
        );
      }
    }
    if (!hasFrom) return report(where, `${written} is relative and needs a source page (\`from\`) to resolve against`);
    if (page === undefined) return; // the invalid `from` is already reported
    let resolved: URL;
    try {
      resolved = new URL(href, page);
    } catch {
      // Unreachable for a spelling that passed the checks above; a finding, never a thrown batch.
      return report(where, `${written} does not resolve against its source page`);
    }
    const shown = `${written} (resolved to ${JSON.stringify(resolved.pathname + (hash === -1 ? '' : href.slice(hash)))})`;
    const local = withinPrefix(resolved.pathname);
    if (resolved.origin !== origin.origin || local === undefined) return report(where, outsidePrefix(shown));
    checkLocal(where, local, fragment, shown);
  };

  /** The prefixed URL of a reference's `from` page, or the problem that makes it unusable. */
  const sourcePage = (from: unknown): { problem: string } | { url: URL } => {
    const at = (path: string) => new URL(base === '/' ? path : base + path, origin);
    if (typeof from !== 'object' || from === null) {
      return { problem: `source page ${JSON.stringify(from)} is neither a document identity nor a { path }` };
    }
    if ('path' in from) {
      const checked = sourcePagePath((from as { path: unknown }).path, origin);
      return 'problem' in checked ? { problem: `source page ${checked.problem}` } : { url: at(checked.path) };
    }
    const { collection, id } = from as { collection?: unknown; id?: unknown };
    if (typeof collection !== 'string' || typeof id !== 'string') {
      return { problem: `source page ${JSON.stringify(from)} needs a string collection and id` };
    }
    const entry = byIdentity.get(pairKey({ collection, id }));
    const identity = identityOf({ collection, id });
    if (entry === undefined) return { problem: `source page "${identity}" names no catalog document` };
    if (entry.document.draft === true) {
      return { problem: `source page "${identity}" is a draft document — a draft is never published, so nothing links from it` };
    }
    return { url: at(entry.path) };
  };

  for (const { source, target, from } of references) {
    // A given `from` is validated whatever the target, so a caller's wrong page is never silent.
    let page: URL | undefined;
    if (from !== undefined) {
      const resolved = sourcePage(from);
      if ('problem' in resolved) report(source, resolved.problem);
      else page = resolved.url;
    }
    if (target.kind === 'document') {
      if (typeof target.collection !== 'string' || typeof target.id !== 'string') {
        report(source, `document reference ${JSON.stringify(target)} needs a string collection and id`);
        continue;
      }
      const identity = identityOf(target);
      const shown = `document reference "${identity}${target.fragment !== undefined ? `#${target.fragment}` : ''}"`;
      const entry = byIdentity.get(pairKey(target));
      if (entry === undefined) report(source, `${shown} names no catalog document`);
      else checkDocument(source, entry, target.fragment, shown);
    } else if (target.kind === 'resource') {
      const shown = `resource reference ${JSON.stringify(target.id)}`;
      if (typeof target.id !== 'string') {
        report(source, `${shown} needs a string id`);
        continue;
      }
      const resource = resources.get(target.id);
      if (resource === undefined) report(source, `${shown} names no admitted resource`);
      else if (resource.kind === 'local' && !files.has(fileName(resource.path))) {
        report(source, `${shown}: local file "${resource.path}" was not emitted — expected "${fileName(resource.path)}"`);
      }
    } else if (target.kind === 'href') {
      const href = target.href;
      const shown = `link ${JSON.stringify(href)}`;
      if (typeof href !== 'string' || href === '') {
        report(source, `${shown} is empty`);
        continue;
      }
      // A document-relative href: no scheme, not starting with "/", and not
      // starting with a character the parser strips (C0 control or space), whose
      // class a reader cannot see from what is written.
      if (!href.startsWith('/') && !/^[\x00-\x20]/.test(href) && !hasScheme(href)) {
        checkRelative(source, href, from !== undefined, page);
        continue;
      }
      // ONE RULE for every other href (docs/SPECS.md, "Document navigation and
      // reference integrity"; relative hrefs took the branch above): it is an
      // absolute http(s) URL or a site-root-relative path, written exactly as the WHATWG URL parser
      // serializes it — `new URL(href)` for an absolute URL, `new URL(href,
      // site)` for a path — except that an absolute URL may omit its root `/`
      // path. The parsed origin alone then decides local or external. Any
      // spelling the parser would rewrite (a backslash, `https:/x`, an
      // uppercase host, a default port, a dot segment, surrounding space…) is
      // refused, so the checker and a browser cannot disagree about the target.
      let parsed: URL | undefined;
      let relative = false;
      try {
        parsed = new URL(href);
      } catch {
        if (href.startsWith('/') && !href.startsWith('//')) {
          try {
            parsed = new URL(href, origin);
            relative = true;
          } catch {
            parsed = undefined;
          }
        }
      }
      if (parsed === undefined) {
        report(source, `${shown} is neither site-root-relative nor an absolute https: URL`);
        continue;
      }
      if (!relative && parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        report(source, `${shown} is not https: (${parsed.protocol})`);
        continue;
      }
      const canonical = parsed.href;
      const written = relative ? origin.origin + href : href;
      const authority = `${parsed.protocol}//${parsed.host}/`;
      const rootOmitted =
        !relative && parsed.pathname === '/' && canonical.startsWith(authority)
          ? authority.slice(0, -1) + canonical.slice(authority.length)
          : undefined;
      if (written !== canonical && written !== rootOmitted) {
        const reads = relative && parsed.origin === origin.origin ? canonical.slice(origin.origin.length) : canonical;
        report(source, `${shown} is not in canonical URL form — the URL parser reads it as ${JSON.stringify(reads)}`);
        continue;
      }
      // Credentials are refused on any origin; URL.origin leaves them out.
      if (parsed.username || parsed.password) {
        report(source, `${shown} carries credentials`);
        continue;
      }
      if (parsed.origin !== origin.origin) {
        if (parsed.protocol !== 'https:') report(source, `${shown} is not https: (${parsed.protocol})`);
        // A canonical external https: URL is syntax-checked only; it is never fetched.
        continue;
      }
      // Local. The raw text equals the serialization, so `?` and `#` can be read
      // off it directly, empty ones included.
      const hash = href.indexOf('#');
      if ((hash === -1 ? href : href.slice(0, hash)).includes('?')) {
        report(source, `${shown} carries a query; a static page is selected by its path`);
        continue;
      }
      const local = withinPrefix(parsed.pathname);
      if (local === undefined) {
        report(source, outsidePrefix(shown));
        continue;
      }
      checkLocal(source, local, hash === -1 ? undefined : href.slice(hash + 1), shown);
    } else {
      report(source, `reference kind ${JSON.stringify((target as { kind?: unknown }).kind)} is not "document", "resource" or "href"`);
    }
  }
  return findings;
}
