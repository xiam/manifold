/**
 * Compare two static builds of one site made with different presentation
 * variants, and say where they disagree about content or fail to differ in
 * design.
 *
 * The rule, in one line: **content agrees, presentation differs.** Concretely:
 *
 *   - Both builds emit the same set of files, ignoring hashed build assets
 *     (`_astro/`). A variant cannot add or drop a page, a source or a download.
 *   - Every file that is not HTML and not a build asset — the machine surfaces,
 *     raw sources, downloads, sitemap — is byte-identical.
 *   - Every HTML page states the same `<head>` metadata (title, description,
 *     canonical, Open Graph, twitter:card, JSON-LD), renders the same heading
 *     ids, and offers the same content and navigation link targets (all links
 *     inside `<article data-authored-content>`, fragments included, plus every
 *     page URL, external link, and heading TOC fragment outside it; layout-chrome
 *     same-page jump anchors outside `<article data-authored-content>` that do
 *     not target a heading id, such as `#lg-index`, are excluded). A variant
 *     arranges navigation; it does not change where it goes.
 *   - **Authored text agrees.** A page's rendered content sits in exactly one
 *     `<article data-authored-content>`; its visible text (tags read as
 *     spaces, entities decoded, whitespace collapsed) is identical in both
 *     builds. This is the rule that covers MDX components: a variant's
 *     component may use any markup, but not other words. If either build has
 *     the region, both must, exactly once. (a missing-region edge case showed
 *     that metadata, ids and links alone let a variant reword a note.)
 *   - Every HTML page differs between the two builds, and so do the
 *     stylesheets. Two "variants" that render the same bytes prove nothing.
 *
 * Pure over its inputs (maps of path -> bytes), so the rules are table-tested
 * in scripts/test/packed-consumer.test.mjs without building anything.
 */

import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

/** Every file under `dist`, as a map of build-relative path -> bytes. */
export async function readBuild(dist) {
  const files = new Map();
  for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const abs = join(entry.parentPath, entry.name);
    files.set(relative(dist, abs).split(sep).join('/'), await readFile(abs));
  }
  return files;
}

export const isBuildAsset = (path) => path.startsWith('_astro/');

/** The `<head>` tags that carry content, in document order. */
export function headMetadata(html) {
  const head = /<head[^>]*>([\s\S]*?)<\/head>/i.exec(html)?.[1] ?? '';
  const tags =
    /<title>[\s\S]*?<\/title>|<meta\s[^>]*(?:name|property)="[^"]+"[^>]*>|<link\s[^>]*rel="canonical"[^>]*>|<script type="application\/ld\+json">[\s\S]*?<\/script>/gi;
  return head.match(tags) ?? [];
}

/** Ids of rendered headings, in document order. */
export const headingIds = (html) => [...html.matchAll(/<h[1-6][^>]*\sid="([^"]+)"/gi)].map((m) => m[1]);

/** Every distinct `<a href>` target on a page, sorted. */
export const linkTargets = (html) => [...new Set([...html.matchAll(/<a\s[^>]*href="([^"]*)"/gi)].map((m) => m[1]))].sort();

/**
 * Comparable link targets for cross-design parity: every `<a href>` inside
 * `<article data-authored-content>` (including authored fragment links such as
 * GFM footnotes), plus every `<a href>` outside it except same-page layout-chrome
 * fragment links that do not target a rendered heading id.
 */
export function comparableLinkTargets(html) {
  const headings = new Set(headingIds(html));
  const authored = authoredRegions(html);
  const targets = new Set();
  for (const region of authored) {
    for (const href of linkTargets(region)) targets.add(href);
  }
  const chrome = html.replace(/<article\s[^>]*data-authored-content[^>]*>[\s\S]*?<\/article>/gi, '');
  for (const href of linkTargets(chrome)) {
    if (href.startsWith('#') && !headings.has(href.slice(1))) continue;
    targets.add(href);
  }
  return [...targets].sort();
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Visible text of an HTML fragment: tags as spaces, entities decoded, whitespace collapsed. */
export const visibleText = (html) =>
  html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
      e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e.toLowerCase()] ?? m,
    )
    .replace(/\s+/g, ' ')
    .trim();

/** The authored-content regions of a page (expected: none or exactly one). */
export const authoredRegions = (html) =>
  [...html.matchAll(/<article\s[^>]*data-authored-content[^>]*>([\s\S]*?)<\/article>/gi)].map((m) => m[1]);

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Findings (strings) for every way builds `a` and `b` break the rule above.
 * `labels` names them in messages.
 */
export function compareVariantBuilds(a, b, labels = ['a', 'b']) {
  const [la, lb] = labels;
  const findings = [];
  const content = (files) => [...files.keys()].filter((p) => !isBuildAsset(p)).sort();
  const pa = content(a);
  const pb = content(b);
  for (const p of pa.filter((p) => !b.has(p))) findings.push(`${p}: emitted by ${la} but not by ${lb}`);
  for (const p of pb.filter((p) => !a.has(p))) findings.push(`${p}: emitted by ${lb} but not by ${la}`);

  const decoder = new TextDecoder();
  let pages = 0;
  for (const path of pa.filter((p) => b.has(p))) {
    const x = a.get(path);
    const y = b.get(path);
    if (!path.endsWith('.html')) {
      if (!x.equals(y)) findings.push(`${path}: machine surface differs between ${la} and ${lb}`);
      continue;
    }
    pages += 1;
    const hx = decoder.decode(x);
    const hy = decoder.decode(y);
    if (!same(headMetadata(hx), headMetadata(hy))) findings.push(`${path}: <head> metadata differs between ${la} and ${lb}`);
    if (!same(headingIds(hx), headingIds(hy))) findings.push(`${path}: rendered heading ids differ between ${la} and ${lb}`);
    if (!same(comparableLinkTargets(hx), comparableLinkTargets(hy))) findings.push(`${path}: link targets differ between ${la} and ${lb}`);
    const ra = authoredRegions(hx);
    const rb = authoredRegions(hy);
    if (ra.length > 0 || rb.length > 0) {
      if (ra.length !== 1 || rb.length !== 1) {
        findings.push(`${path}: expected one authored-content region in each build, found ${ra.length} in ${la} and ${rb.length} in ${lb}`);
      } else if (visibleText(ra[0]) !== visibleText(rb[0])) {
        const ta = visibleText(ra[0]);
        const tb = visibleText(rb[0]);
        let at = 0;
        while (at < ta.length && ta[at] === tb[at]) at += 1;
        findings.push(
          `${path}: authored content differs between ${la} and ${lb} at character ${at}: ` +
            `${JSON.stringify(ta.slice(Math.max(0, at - 20), at + 40))} vs ${JSON.stringify(tb.slice(Math.max(0, at - 20), at + 40))}`,
        );
      }
    }
    if (x.equals(y)) findings.push(`${path}: HTML is identical in ${la} and ${lb} — the variants do not differ`);
  }
  if (pages === 0) findings.push('no HTML page is common to both builds');

  const css = (files) =>
    [...files.entries()]
      .filter(([p]) => isBuildAsset(p) && p.endsWith('.css'))
      .sort(([p], [q]) => (p < q ? -1 : 1))
      .map(([, bytes]) => decoder.decode(bytes))
      .join('\n');
  const ca = css(a);
  const cb = css(b);
  if (ca === '' || cb === '') findings.push(`a build emitted no stylesheet (${la}: ${ca.length} bytes, ${lb}: ${cb.length} bytes)`);
  else if (ca === cb) findings.push(`stylesheets are identical in ${la} and ${lb} — the variants do not differ`);
  return findings;
}
