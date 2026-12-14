/**
 * Shared presentation prop contract and helpers for documentation sites.
 *
 * Pure TypeScript with zero I/O and zero consumer imports. Both
 * `@maquinista-dev/manifold/astro` and optional packaged themes implement
 * against these types so layouts and route helpers share one authoritative
 * contract.
 */
import type { ImageMetadata } from 'astro';
import { normalizeBase, type Breadcrumb, type NavigationItem, type PublishedDocument, type TocEntry } from './content.js';
import type { DiscoveryData } from './metadata.js';
import type { PublishingSite } from './surfaces.js';

/** A labelled link (relative, site-root, or external URL). */
export type Link = { readonly label: string; readonly href: string };

/** Everything `<head>` carries for a page. */
export type PageHead = {
  readonly documentTitle: string;
  readonly description: string;
  readonly discovery: DiscoveryData;
};

/** Landing-page feature highlight item. */
export type LandingFeature = {
  readonly title: string;
  readonly body: string;
};

/** Typed landing-page copy passed to a landing layout. */
export type Landing = {
  readonly title: string;
  readonly description: string;
  readonly updatedDate?: Date;
  readonly eyebrow?: string;
  readonly headline: string;
  readonly lede: string;
  readonly primary: Link;
  readonly secondary: Link;
  readonly install: { readonly label: string; readonly command: string; readonly note?: string };
  readonly features: readonly LandingFeature[];
  readonly closing: { readonly heading: string; readonly body: string; readonly link: Link };
};

/** Props passed to a landing page layout (`Landing.astro`). */
export type LandingProps = {
  readonly head: PageHead;
  readonly landing: Landing;
  readonly site: PublishingSite;
};

/** A document resource link (local download or external specification). */
export type ResourceLink = Link & {
  readonly mediaType: string;
  readonly external: boolean;
};

/** Typed page model handed to a document layout. */
export type DocumentPage<D extends PublishedDocument = PublishedDocument> = {
  readonly head: PageHead;
  readonly site: PublishingSite;
  readonly title: string;
  readonly description: string;
  readonly collectionTitle: string;
  /** `YYYY-MM-DD`, when the document declares `updatedDate`. */
  readonly updated?: string;
  readonly path: string;
  readonly navigation: readonly NavigationItem<D>[];
  readonly breadcrumbs: readonly Breadcrumb[];
  readonly previous?: Link;
  readonly next?: Link;
  readonly toc: readonly TocEntry[];
  readonly resources: readonly ResourceLink[];
  readonly related: readonly Link[];
  readonly sourceHref?: string;
};

/** Props passed to a document layout (`DocumentLayout.astro`). */
export type DocumentLayoutProps<D extends PublishedDocument = PublishedDocument> = {
  readonly page: DocumentPage<D>;
};

/** Props passed to an editorial `<Note>` MDX component. */
export type NoteProps = {
  readonly title?: string;
  readonly note: string;
};

/** Props passed to a static `<Diagram>` MDX component. */
export type DiagramProps = {
  readonly src: string;
  readonly alt: string;
  readonly caption: string;
  readonly description: string;
  /** Optional site base prefix; falls back to Astro's `BASE_URL` or `/`. */
  readonly base?: string;
};

/** Props passed to a local-image `<Figure>` MDX component. */
export type FigureProps = {
  readonly src: ImageMetadata;
  readonly alt: string;
  readonly caption: string;
};

/**
 * The five Astro components a documentation theme or custom presentation
 * supplies. Typed structurally so consumers can pass Astro component modules
 * without coupling manifold's core subpaths to `.astro` files.
 */
export type ThemeComponents = {
  readonly Landing?: unknown;
  readonly DocumentLayout: unknown;
  readonly Note?: unknown;
  readonly Diagram?: unknown;
  readonly Figure?: unknown;
};

/**
 * Join a site base prefix onto a site-root path (`^[/\\](?![/\\])`, resolving
 * dot segments against the site root first so links cannot traverse out of the
 * deployment prefix) or an unprefixed same-origin URL (explicit `http(s):` or
 * network-path `//` when `origin` is supplied), leaving page-relative links,
 * fragments, already-prefixed destinations, and external URLs unchanged.
 */
export function themeSiteHref(base: string | undefined, href: string, origin?: string): string {
  // Match WHATWG URL parsing by stripping leading/trailing ASCII C0 controls and spaces.
  const trimmed = href.replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/g, '');
  if (/^[/\\](?![/\\])/.test(trimmed)) {
    const prefix = normalizeBase(base);
    if (prefix === '/') return href;
    // Resolve dot segments (including `%2e`/`%2e%2e` and backslashes) against the
    // site root before applying the deployment prefix so a site-root link can
    // never traverse out of `prefix`.
    const resolved = new URL(trimmed, 'https://manifold.invalid');
    const normalizedPath = `${resolved.pathname}${resolved.search}${resolved.hash}`;
    if (resolved.pathname === prefix || resolved.pathname.startsWith(`${prefix}/`)) {
      return normalizedPath;
    }
    return `${prefix}${normalizedPath}`;
  }
  if (origin && /^(?:https?:[/\\]|(?:\/\/|\\\\|\/\\|\\\/))/i.test(trimmed)) {
    const prefix = normalizeBase(base);
    if (prefix === '/') return href;
    try {
      const expected = new URL(origin);
      const target = new URL(trimmed, expected);
      if (target.origin !== expected.origin) return href;
      if (target.pathname === prefix || target.pathname.startsWith(`${prefix}/`)) {
        return href;
      }
      target.pathname = `${prefix}${target.pathname.startsWith('/') ? target.pathname : `/${target.pathname}`}`;
      if (/^(?:\/\/|\\\\|\/\\|\\\/)/.test(trimmed)) {
        return `//${target.host}${target.pathname}${target.search}${target.hash}`;
      }
      return target.href;
    } catch {
      return href;
    }
  }
  return href;
}

/** Stable element ID for a diagram's visible description (`aria-describedby`). */
export function diagramDescriptionId(src: string): string {
  return `diagram-${src.replace(/^.*\//, '').replace(/\.svg$/, '').replace(/[^a-z0-9-]/gi, '-')}-description`;
}

/**
 * Validate `<Figure>` words at build time: both `alt` and `caption` must be
 * non-empty strings, and neither stands in for the other.
 */
export function figureWords({ alt, caption }: { alt?: unknown; caption?: unknown }): { alt: string; caption: string } {
  const missing = [
    typeof alt === 'string' && alt.trim() !== '' ? '' : 'alt',
    typeof caption === 'string' && caption.trim() !== '' ? '' : 'caption',
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(
      `<Figure> needs non-empty ${missing.join(' and ')}: a figure is informative, so it has alt text and a caption, and neither replaces the other`,
    );
  }
  return { alt: alt as string, caption: caption as string };
}

/** Marker attribute placed on Manifold's canonical inline copy-code `<script>`. */
export const CODE_COPY_SCRIPT_ATTR = 'data-manifold-copy';

/**
 * Canonical offline progressive-enhancement script emitted by the packaged
 * `ledger` and `harbor` layouts to add click-to-copy icon buttons to `<pre>`
 * blocks. Uses CSS mask icons (zero inline `<svg>`), performs zero network
 * requests, leaves server-rendered HTML and `/llms-full.txt` unchanged, and
 * sets `data-copied="true"` only after a confirmed clipboard write.
 */
export const CODE_COPY_SCRIPT = [
  '(() => {',
  '  const fallbackCopy = (text) => {',
  '    const prev = document.activeElement;',
  '    const ta = document.createElement("textarea");',
  '    ta.value = text;',
  '    ta.setAttribute("readonly", "");',
  '    ta.style.position = "fixed";',
  '    ta.style.top = "-9999px";',
  '    ta.style.opacity = "0";',
  '    document.body.appendChild(ta);',
  '    let ok = false;',
  '    try {',
  '      ta.focus();',
  '      ta.select();',
  '      ok = document.execCommand("copy") === true;',
  '    } catch {',
  '      ok = false;',
  '    } finally {',
  '      ta.remove();',
  '      if (prev && typeof prev.focus === "function") prev.focus({ preventScroll: true });',
  '    }',
  '    return ok;',
  '  };',
  '  for (const pre of document.querySelectorAll("pre")) {',
  '    if (pre.parentElement && pre.parentElement.classList.contains("mf-code-wrap")) continue;',
  '    const wrap = document.createElement("div");',
  '    wrap.className = "mf-code-wrap";',
  '    pre.parentNode.insertBefore(wrap, pre);',
  '    wrap.appendChild(pre);',
  '    const btn = document.createElement("button");',
  '    btn.type = "button";',
  '    btn.className = "mf-copy-btn";',
  '    btn.setAttribute("aria-label", "Copy code");',
  '    let timer;',
  '    const markCopied = () => {',
  '      btn.dataset.copied = "true";',
  '      btn.setAttribute("aria-label", "Copied");',
  '      clearTimeout(timer);',
  '      timer = setTimeout(() => {',
  '        delete btn.dataset.copied;',
  '        btn.setAttribute("aria-label", "Copy code");',
  '      }, 1500);',
  '    };',
  '    btn.addEventListener("click", () => {',
  '      const code = pre.querySelector("code");',
  '      const text = code ? code.textContent : pre.textContent;',
  '      if (!text) return;',
  '      const cb = navigator.clipboard;',
  '      if (cb && typeof cb.writeText === "function") {',
  '        cb.writeText(text).then(markCopied, () => {',
  '          if (fallbackCopy(text)) markCopied();',
  '        });',
  '      } else if (fallbackCopy(text)) {',
  '        markCopied();',
  '      }',
  '    });',
  '    wrap.appendChild(btn);',
  '  }',
  '})();',
].join('\n');

/**
 * Return `true` only when a `<script>` element's attributes and text body match
 * Manifold's exact canonical inline copy-code script: carries
 * `data-manifold-copy`, carries no `src`, no event-handler or extra attributes
 * (at most an empty or `text/javascript` `type`), and matches
 * `CODE_COPY_SCRIPT` verbatim.
 */
export function isAllowedThemeScript(attribs: Readonly<Record<string, string>>, body: string): boolean {
  if (!Object.prototype.hasOwnProperty.call(attribs, CODE_COPY_SCRIPT_ATTR)) return false;
  if (attribs[CODE_COPY_SCRIPT_ATTR] !== '') return false;
  for (const rawKey of Object.keys(attribs)) {
    const key = rawKey.toLowerCase();
    if (key === CODE_COPY_SCRIPT_ATTR) continue;
    if (key === 'type') {
      const normalized = (attribs[rawKey] ?? '').trim().toLowerCase();
      if (normalized !== '' && normalized !== 'text/javascript') return false;
      continue;
    }
    return false;
  }
  return body === CODE_COPY_SCRIPT;
}
