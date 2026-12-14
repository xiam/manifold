/**
 * Prefix correctness over a built site.
 *
 * A site built for a prefix such as `/kestrel` is mounted by its host at that
 * prefix: `dist/index.html` is served as `/kestrel/`. Astro 7.4.1 writes
 * `dist/` without a prefix directory, so a link the build forgot to prefix is
 * not a missing file in `dist/`; it is a link that leaves the site once
 * mounted. Nothing in the build fails on it. This module reads the built files
 * the way a browser and a crawler on the mounted site would, and reports every
 * same-origin URL that falls outside the prefix.
 *
 * What it reads:
 *
 *   - **HTML pages** (`.html` only), parsed with htmlparser2 so attributes
 *     are decoded as a browser decodes them: every `href`, `src`, `srcset`
 *     candidate, `poster`, `action` and `formaction`, and every `url()` in a
 *     `style` attribute or `<style>` element, resolved against the page's own
 *     prefixed URL — so a site-root `/x`, a page-relative `../x` and an
 *     absolute same-origin URL are each judged where a browser would land.
 *     Every absolute same-origin URL elsewhere (Open Graph `content`, JSON-LD,
 *     text) too. Every page must state a prefixed canonical link, and with
 *     `feedAlternate` an RSS alternate link, so a page that silently lost one
 *     does not pass.
 *   - **Stylesheets** (`.css`): every `url(…)` and `@import`, read by
 *     Lightning CSS, against the stylesheet's own prefixed URL (a font a stylesheet
 *     names is fetched by the browser like any other link).
 *   - **Machine surfaces** (the caller names them): every absolute same-origin
 *     URL, and in `robots.txt` every `Allow:` and `Disallow:` path. Each named
 *     surface must exist and name at least one same-origin URL.
 *
 * What it does not read: served raw `.md`/`.mdx` sources and the document
 * bodies `llms-full.txt` quotes keep the author's prefix-free paths on purpose
 * (they are source text, not links); only absolute URLs in them are judged.
 * Other origins are never fetched or judged.
 *
 * Pure over its inputs (maps of path -> bytes or text), so the rules are
 * table-tested in scripts/test/site-prefix.test.mjs without building anything.
 */

import { Parser } from 'htmlparser2';
import { transform, transformStyleAttribute } from 'lightningcss';

/** True when `pathname` is the prefix itself or lies under it, by whole segment. */
export const insidePrefix = (pathname, base) => base === '/' || pathname === base || pathname.startsWith(`${base}/`);

/** The URL a host serving `dist/` at `base` gives the built file `path`. */
export function pageUrl(path, origin, base) {
  const served = path === 'index.html' ? '' : path.endsWith('/index.html') ? path.slice(0, -'index.html'.length) : path;
  return new URL(`${base === '/' ? '' : base}/${served}`, origin).href;
}

/** Attributes whose value is one URL a browser follows or fetches. */
const URL_ATTRIBUTES = new Set(['href', 'xlink:href', 'src', 'poster', 'action', 'formaction']);
/** Attributes whose value is a list of image candidates. */
const SRCSET_ATTRIBUTES = new Set(['srcset', 'imagesrcset']);

/**
 * A built HTML page read the way a browser reads it, with htmlparser2: every
 * attribute decoded with HTML's own character-reference rules (`&sol;`, a
 * numeric reference without its semicolon), and the raw text of `<style>` and
 * `<script>` kept apart. A hand-written five-entity decoder missed
 * `href="&sol;outside&sol;"`, which a browser follows to `/outside/` (#31
 * so entity-encoded attributes and inline styles are scanned accurately).
 *
 * @returns {{ urls: {name: string, value: string}[], styles: string[], texts: string[], links: {rel: string[], type?: string, href?: string}[] }}
 *   `urls`: URL-valued attributes, `srcset` split into candidates; `styles`:
 *   CSS from `style` attributes and `<style>` elements, `{ css, attribute }`; `texts`: every other
 *   attribute value and text run (JSON-LD, Open Graph `content`, prose), read
 *   for absolute URLs; `links`: the page's `<link>` elements.
 */
export function readPage(html) {
  const urls = [];
  const styles = [];
  const texts = [];
  const links = [];
  let rawText = null;
  let styleText = '';
  const parser = new Parser(
    {
      onopentag(name, attribs) {
        for (const [attr, value] of Object.entries(attribs)) {
          if (SRCSET_ATTRIBUTES.has(attr)) {
            for (const candidate of value.split(',')) {
              const url = candidate.trim().split(/\s+/)[0];
              if (url) urls.push({ name: attr, value: url });
            }
          } else if (URL_ATTRIBUTES.has(attr)) urls.push({ name: attr, value });
          else if (attr === 'style') styles.push({ css: value, attribute: true });
          else texts.push(value);
        }
        if (name === 'link') links.push({ rel: (attribs.rel ?? '').toLowerCase().split(/\s+/), type: attribs.type, href: attribs.href });
        if (name === 'style' || name === 'script') {
          rawText = name;
          styleText = '';
        }
      },
      ontext(text) {
        // A <style> element's text may arrive in several runs: read it whole.
        if (rawText === 'style') styleText += text;
        else texts.push(text);
      },
      onclosetag(name) {
        if (name === 'style' && rawText === 'style') styles.push({ css: styleText, attribute: false });
        if (name === rawText) rawText = null;
      },
    },
    { decodeEntities: true, lowerCaseAttributeNames: true, lowerCaseTags: true },
  );
  parser.write(html);
  parser.end();
  return { urls, styles, texts, links };
}

/** The URL-valued attributes of an HTML document, decoded: `[{ name, value }]`, `srcset` split into candidates. */
export const urlAttributes = (html) => readPage(html).urls;

/**
 * Every URL a stylesheet references — `url(…)` in any spelling, every
 * `image-set()` candidate and every `@import` — read by Lightning CSS, the parser Vite builds these sites with.
 * A text reader gets CSS tokenization wrong in both directions: it misses an
 * escaped function name (`u\\72l(…)`)
 * and a quoted URL continued across an escaped newline, treated comment-like
 * characters inside a quoted URL as a comment, and reported `content: "url(…)"`,
 * which is a string and fetches nothing.
 * `attribute` reads a `style` attribute's declaration list instead of a
 * stylesheet. A declaration or rule the parser cannot read is dropped, as a
 * browser drops it.
 */
export function cssUrls(css, { attribute = false } = {}) {
  const urls = [];
  // Lightning CSS's Url visitor does not reach every URL: image-set()
  // candidates, including the bare-string form, are missed. So every parsed
  // node shaped like a URL — a `url` string with
  // its source `loc` — is collected by walking the whole tree: a stylesheet
  // (rules, @import, @font-face, nested @media and @supports) or a style
  // attribute's declarations. A `content` string is a string node, not a URL.
  const walk = (node) => {
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
    } else if (node !== null && typeof node === 'object') {
      if (typeof node.url === 'string' && node.loc !== null && typeof node.loc === 'object') urls.push(node.url);
      for (const child of Object.values(node)) walk(child);
    }
  };
  const code = Buffer.from(css);
  if (attribute) transformStyleAttribute({ code, errorRecovery: true, visitor: { Declaration: walk } });
  else transform({ filename: 'scan.css', code, errorRecovery: true, visitor: { StyleSheet: walk } });
  return urls;
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every absolute URL on `origin` written in `text`, as written. */
export function sameOriginUrls(text, origin) {
  const host = escapeRegExp(new URL(origin).host);
  // Sentence punctuation after a URL in prose ("see https://x.example/llms.txt.") is not part of it.
  return [...text.matchAll(new RegExp(`\\bhttps?://${host}(?![\\w.:-])[^\\s"'<>)\\]\\\\]*`, 'gi'))].map((m) => m[0].replace(/[.,;:!?]+$/, ''));
}

/**
 * Judge one URL as written on a page or stylesheet at `at`: resolved there,
 * and if it lands on the site's origin, inside the prefix. Returns the finding,
 * `null` when it passes, or `undefined` when it is not a same-origin URL.
 */
function judge(where, label, value, at, { origin, base }) {
  if (value === '' || value.startsWith('#') || /^data:/i.test(value)) return undefined;
  let url;
  try {
    url = new URL(value, at);
  } catch {
    return `${where}: ${label} "${value}" is not a URL a browser can resolve`;
  }
  if (!/^https?:$/.test(url.protocol) || url.host !== new URL(origin).host) return undefined;
  return insidePrefix(url.pathname, base) ? null : `${where}: ${label} "${value}" resolves to "${url.pathname}", outside the site prefix "${base}"`;
}

/**
 * Findings for one built HTML page. Returns `{ findings, checked }`: `checked`
 * counts the same-origin URLs judged, so a caller can refuse a vacuous pass.
 */
export function pageFindings(path, html, { origin, base, feedAlternate = false }) {
  const findings = [];
  let checked = 0;
  const page = pageUrl(path, origin, base);
  const { urls, styles, texts, links } = readPage(html);
  const record = (result) => {
    if (result === undefined) return;
    checked += 1;
    if (result !== null) findings.push(result);
  };
  for (const { name, value } of urls) record(judge(path, name, value, page, { origin, base }));
  // Inline CSS resolves against the page itself (tidepool inlines every stylesheet).
  for (const { css, attribute } of styles) for (const value of cssUrls(css, { attribute })) record(judge(path, 'url()', value, page, { origin, base }));
  for (const text of texts) for (const written of sameOriginUrls(text, origin)) record(judge(path, 'URL', written, page, { origin, base }));
  const canonical = links.find((l) => l.rel.includes('canonical'))?.href;
  if (canonical === undefined) findings.push(`${path}: states no canonical link`);
  else if (!URL.canParse(canonical) || new URL(canonical).origin !== new URL(origin).origin || !insidePrefix(new URL(canonical).pathname, base)) {
    findings.push(`${path}: canonical "${canonical}" is not an absolute URL under the site prefix "${base}"`);
  }
  if (feedAlternate) {
    const alternate = links.find((l) => l.rel.includes('alternate') && l.type === 'application/rss+xml')?.href;
    if (alternate === undefined) findings.push(`${path}: states no RSS alternate link`);
    else if (!insidePrefix(new URL(alternate, page).pathname, base)) {
      findings.push(`${path}: RSS alternate "${alternate}" is outside the site prefix "${base}"`);
    }
  }
  return { findings, checked };
}

/** Findings for one stylesheet: every URL it references that resolves on the site's origin. */
export function stylesheetFindings(path, css, { origin, base }) {
  const findings = [];
  let checked = 0;
  const sheet = pageUrl(path, origin, base);
  for (const value of cssUrls(css)) {
    const result = judge(path, 'url()', value, sheet, { origin, base });
    if (result === undefined) continue;
    checked += 1;
    if (result !== null) findings.push(result);
  }
  return { findings, checked };
}

/** Findings for one machine surface: every absolute same-origin URL, and robots.txt paths. */
export function surfaceFindings(path, text, { origin, base }) {
  const findings = [];
  let checked = 0;
  for (const written of sameOriginUrls(text, origin)) {
    checked += 1;
    const { pathname } = new URL(written);
    if (!insidePrefix(pathname, base)) findings.push(`${path}: URL "${written}" names "${pathname}", outside the site prefix "${base}"`);
  }
  if (path === 'robots.txt') {
    for (const [, field, value] of text.matchAll(/^(Allow|Disallow):[ \t]*(\S*)/gim)) {
      if (value === '') continue;
      checked += 1;
      // A robots pattern, not a path: `*` and `$` are operators, and the prefix's
      // own `*` is written `%2A` (docs/SPECS.md, surfaces under a prefix).
      const literal = value.split(/[*$]/)[0];
      if (!insidePrefix(literal, base)) {
        findings.push(`${path}: ${field}: "${value}" is outside the site prefix "${base}"`);
      }
    }
  }
  return { findings, checked };
}

/**
 * Findings for a whole prefixed build: every HTML page and every named
 * surface. `files` maps build-relative paths to bytes or text.
 *
 * @param {Map<string, Buffer|string>} files
 * @param {{ origin: string, base: string, surfaces: string[], feedAlternate?: boolean }} options
 * @returns {{ findings: string[], pages: number, urls: number }}
 */
export function prefixedBuildFindings(files, { origin, base, surfaces, feedAlternate = false }) {
  if (base === '/') throw new Error('prefixedBuildFindings needs a prefix; at the root every same-origin path is inside it');
  const text = (value) => (typeof value === 'string' ? value : new TextDecoder().decode(value));
  const findings = [];
  let pages = 0;
  let urls = 0;
  for (const [path, bytes] of [...files.entries()].sort(([p], [q]) => (p < q ? -1 : 1))) {
    if (path.endsWith('.css')) {
      const result = stylesheetFindings(path, text(bytes), { origin, base });
      findings.push(...result.findings);
      urls += result.checked;
      continue;
    }
    if (!path.endsWith('.html')) continue;
    pages += 1;
    const result = pageFindings(path, text(bytes), { origin, base, feedAlternate });
    findings.push(...result.findings);
    urls += result.checked;
  }
  if (pages === 0) findings.push('the build has no HTML page to check');
  for (const surface of surfaces) {
    if (!files.has(surface)) {
      findings.push(`${surface}: was not emitted`);
      continue;
    }
    const result = surfaceFindings(surface, text(files.get(surface)), { origin, base });
    findings.push(...result.findings);
    urls += result.checked;
    if (result.checked === 0) findings.push(`${surface}: names no same-origin URL, so nothing in it proves the prefix`);
  }
  return { findings, pages, urls };
}

/**
 * A build file's identity for the layout comparison. Outside `_astro/` it is
 * the path. Inside it, Astro names each asset by a content hash, and some
 * assets legitimately differ under a prefix — a stylesheet names its fonts by
 * prefixed URL, and Astro's image transform hash covers the base — so an asset
 * is matched by its name without the hash: `_astro/doctor-output.CH88C2LH_Z1fFkvw.webp`
 * is `_astro/doctor-output.webp`.
 */
export const layoutKey = (path) => (path.startsWith('_astro/') ? path.replace(/\.[A-Za-z0-9_-]+(\.[A-Za-z0-9]+)$/, '$1') : path);

/**
 * Findings when a prefixed build's layout is not the root build's: the same
 * files (build assets matched by `layoutKey`, counted, so a dropped image size
 * is a finding) and no directory named after the prefix. The host mounts
 * `dist/` at the prefix, so the prefix must never appear as a directory inside it.
 */
export function layoutFindings(rootFiles, prefixedFiles, base) {
  const findings = [];
  const top = `${base.slice(1).split('/')[0]}/`;
  for (const p of [...prefixedFiles.keys()].filter((p) => p.startsWith(top))) {
    findings.push(`${p}: the prefixed build wrote a "${top}" directory; dist/ must hold no prefix directory`);
  }
  const count = (files) => {
    const counts = new Map();
    for (const p of files.keys()) counts.set(layoutKey(p), (counts.get(layoutKey(p)) ?? 0) + 1);
    return counts;
  };
  const root = count(rootFiles);
  const prefixed = count(prefixedFiles);
  for (const key of [...new Set([...root.keys(), ...prefixed.keys()])].sort()) {
    const [r, p] = [root.get(key) ?? 0, prefixed.get(key) ?? 0];
    if (r === p) continue;
    findings.push(
      r === 0 ? `${key}: emitted by the prefixed build but not by the root build`
      : p === 0 ? `${key}: emitted by the root build but not by the prefixed build`
      : `${key}: ${r} file(s) in the root build, ${p} in the prefixed build`,
    );
  }
  return findings;
}

/**
 * A copy of `files` with one built file's text changed: the first `from`
 * becomes `to`. For negative controls that simulate a URL built without the
 * join helper by patching the built text. Refuses a `from` the file does not
 * hold, so a control whose target moved fails loudly instead of passing on an
 * unchanged build.
 */
export function patchedBuild(files, path, from, to) {
  const value = files.get(path);
  if (value === undefined) throw new Error(`control precondition: the build has no ${path} to patch`);
  const text = typeof value === 'string' ? value : new TextDecoder().decode(value);
  if (!text.includes(from)) throw new Error(`control precondition: ${path} does not contain ${JSON.stringify(from)}`);
  return new Map(files).set(path, text.replace(from, to));
}
