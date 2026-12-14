/**
 * Concrete emitted-path coexistence and collision detection for `manifoldDocs`.
 *
 * Uses the exact same normalized collision keys (`normalizePublicationPath`)
 * and page output-file claims (`/index.html` for `/`, `<key>/index.html` and
 * `<key>.html` for non-root pages) as `buildDocumentCatalog`.
 */
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import {
  normalizePublicationPath,
  publishedDocuments,
  type DocumentCatalog,
  type PublishedDocument,
} from '../content.js';
import type { DynamicPageRoute, ResolvedManifoldRoutes, StaticPageRoute } from './types.js';

const CORE_PAGE_EXTENSIONS: readonly string[] = [
  '.astro',
  '.html',
  '.markdown',
  '.mdown',
  '.mkdn',
  '.mkd',
  '.mdwn',
  '.md',
];
const ENDPOINT_EXTENSIONS: readonly string[] = ['.ts', '.js'];

/**
 * Active page extensions for an Astro 7.4.1 project based on its configured
 * integrations. Core Astro discovers `.astro`, `.html`, and Markdown
 * extensions; `.mdx` is active only when `@astrojs/mdx` is registered.
 */
export function resolveActivePageExtensions(
  integrations?: readonly { readonly name?: string }[],
): readonly string[] {
  const hasMdx = integrations?.some((integration) => integration?.name === '@astrojs/mdx') ?? false;
  return hasMdx ? [...CORE_PAGE_EXTENSIONS, '.mdx'] : CORE_PAGE_EXTENSIONS;
}

export type FixedEndpointSpec = {
  readonly routeKey: 'landing' | 'llms' | 'llmsFull' | 'robots';
  readonly label: string;
  readonly kind: 'page' | 'file';
  readonly path: string;
};

/** Enabled fixed injected endpoints in canonical order. */
export function enabledFixedEndpoints(routes: ResolvedManifoldRoutes): FixedEndpointSpec[] {
  const out: FixedEndpointSpec[] = [];
  if (routes.landing) out.push({ routeKey: 'landing', label: 'injected route landing ("/")', kind: 'page', path: '/' });
  if (routes.llms) out.push({ routeKey: 'llms', label: 'injected route llms ("/llms.txt")', kind: 'file', path: '/llms.txt' });
  if (routes.llmsFull) out.push({ routeKey: 'llmsFull', label: 'injected route llmsFull ("/llms-full.txt")', kind: 'file', path: '/llms-full.txt' });
  if (routes.robots) out.push({ routeKey: 'robots', label: 'injected route robots ("/robots.txt")', kind: 'file', path: '/robots.txt' });
  return out;
}

function decodeRouteKey(rawPath: string, site: string): { readonly path: string; readonly key: string } {
  try {
    return normalizePublicationPath(rawPath, site);
  } catch {
    // Explicit Astro pages under `src/pages/` can contain characters such as
    // spaces (e.g. `src/pages/release notes.astro`) that Astro builds cleanly
    // even though the document catalog refuses them as publication inputs.
    // Compute Astro-compatible decoded, NFC-normalized, lowercased collision
    // keys without applying catalog input restrictions to unrelated pages.
    const normalized = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
    const trailing = normalized.length > 1 && normalized.endsWith('/');
    const inner = normalized.slice(1, trailing ? -1 : undefined);
    const segments = inner === ''
      ? []
      : inner.split('/').map((segment) => {
          try {
            return decodeURIComponent(segment);
          } catch {
            return segment;
          }
        });
    const key = (segments.length === 0 ? '/' : `/${segments.join('/')}`).normalize('NFC').toLowerCase();
    return { path: normalized, key };
  }
}

/**
 * Collision keys and output-file claims for a concrete route, matching
 * `buildDocumentCatalog`'s `claim()` semantics while tolerating valid explicit
 * Astro filesystem routes (such as filenames with spaces).
 */
export function routeClaims(
  rawPath: string,
  kind: 'page' | 'file',
  site: string,
): readonly { readonly key: string; readonly display: string }[] {
  const { path, key } = decodeRouteKey(rawPath, site);
  const claims: { key: string; display: string }[] = [{ key, display: path }];
  if (kind === 'page') {
    const files = key === '/' ? ['/index.html'] : [`${key}/index.html`, `${key}.html`];
    for (const file of files) claims.push({ key: file, display: file });
  }
  return claims;
}

/** Classify one relative file under `src/pages/` (POSIX `/` separators). */
export function classifyPagesFile(
  relPath: string,
  pageExtensions: readonly string[] = CORE_PAGE_EXTENSIONS,
): { readonly type: 'static'; readonly route: StaticPageRoute } | { readonly type: 'dynamic'; readonly route: DynamicPageRoute } | undefined {
  const segments = relPath.split('/');
  // Match Astro 7.4.1's filesystem router: ignore segments prefixed with `_`,
  // and dot-prefixed segments other than `.well-known`.
  if (segments.some((segment) => segment.startsWith('_') || (segment.startsWith('.') && segment !== '.well-known'))) {
    return undefined;
  }

  let kind: 'page' | 'file' | undefined;
  let stripped = '';
  for (const rawExt of pageExtensions) {
    const ext = rawExt.startsWith('.') ? rawExt : `.${rawExt}`;
    if (relPath.endsWith(ext)) {
      kind = 'page';
      stripped = relPath.slice(0, -ext.length);
      break;
    }
  }
  if (!kind) {
    for (const ext of ENDPOINT_EXTENSIONS) {
      if (relPath.endsWith(ext)) {
        kind = 'file';
        stripped = relPath.slice(0, -ext.length);
        break;
      }
    }
  }
  if (!kind || stripped === '') return undefined;

  // Astro collapses terminal `index` on both pages AND endpoints (e.g.
  // `robots.txt/index.ts` -> `/robots.txt`, `[...slug]/index.ts` -> `[...slug]`,
  // `index.ts` -> `/`). Files with a suffix like `index.html.ts` have stripped
  // name `index.html`, which does not collapse.
  let collapsed = stripped;
  if (collapsed === 'index') {
    collapsed = '';
  } else if (collapsed.endsWith('/index')) {
    collapsed = collapsed.slice(0, -'/index'.length);
  }

  const file = `src/pages/${relPath}`;
  if (/\[[^\]]+\]/.test(collapsed)) {
    return { type: 'dynamic', route: { file, kind, pattern: collapsed } };
  }

  if (collapsed === '') {
    return { type: 'static', route: { file, kind, path: '/' } };
  }
  if (kind === 'page') {
    return { type: 'static', route: { file, kind: 'page', path: `/${collapsed}/` } };
  }
  return { type: 'static', route: { file, kind: 'file', path: `/${collapsed}` } };
}

/** Enumerate all static and dynamic route files under `<root>/src/pages`. */
export async function scanConsumerPages(
  pagesDir: string,
  options?: { readonly pageExtensions?: readonly string[] },
): Promise<{
  readonly staticRoutes: StaticPageRoute[];
  readonly dynamicRoutes: DynamicPageRoute[];
}> {
  const staticRoutes: StaticPageRoute[] = [];
  const dynamicRoutes: DynamicPageRoute[] = [];
  if (!existsSync(pagesDir)) return { staticRoutes, dynamicRoutes };

  const pageExtensions = options?.pageExtensions ?? CORE_PAGE_EXTENSIONS;
  const entries = await readdir(pagesDir, { recursive: true, withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(pagesDir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();

  for (const relPath of files) {
    const classified = classifyPagesFile(relPath, pageExtensions);
    if (!classified) continue;
    if (classified.type === 'static') staticRoutes.push(classified.route);
    else dynamicRoutes.push(classified.route);
  }
  return { staticRoutes, dynamicRoutes };
}

/**
 * Convert Astro's own `astro:routes:resolved` manifest entries for project
 * routes (`origin === 'project'`) into manifold's static/dynamic route shape.
 * This reflects every active page extension registered by any integration
 * (including `@astrojs/mdx` or custom `addPageExtension` integrations).
 */
export function extractProjectRoutesFromAstro(
  resolvedRoutes: readonly {
    readonly origin: string;
    readonly type: string;
    readonly entrypoint: string;
    readonly pattern: string;
    readonly pathname?: string;
  }[],
): {
  readonly staticRoutes: StaticPageRoute[];
  readonly dynamicRoutes: DynamicPageRoute[];
} {
  const staticRoutes: StaticPageRoute[] = [];
  const dynamicRoutes: DynamicPageRoute[] = [];
  for (const route of resolvedRoutes) {
    if (route.origin !== 'project') continue;
    if (route.type !== 'page' && route.type !== 'endpoint') continue;
    const kind: 'page' | 'file' = route.type === 'page' ? 'page' : 'file';
    const file = route.entrypoint.replaceAll('\\', '/');
    if (route.pathname !== undefined) {
      const normalized =
        kind === 'page' && route.pathname !== '/' && !route.pathname.endsWith('/')
          ? `${route.pathname}/`
          : route.pathname;
      staticRoutes.push({ file, kind, path: normalized });
    } else {
      const pattern = route.pattern.replace(/^\/+/, '').replace(/\/+$/, '');
      dynamicRoutes.push({ file, kind, pattern });
    }
  }
  staticRoutes.sort((a, b) => a.file.localeCompare(b.file));
  dynamicRoutes.sort((a, b) => a.file.localeCompare(b.file));
  return { staticRoutes, dynamicRoutes };
}

function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compileSegmentPattern(segment: string): string {
  let out = '';
  let last = 0;
  for (const match of segment.matchAll(/\[(\.\.\.)?[^\]]+\]/g)) {
    out += escapeRegex(segment.slice(last, match.index!));
    out += match[1] ? '.*' : '[^/]+';
    last = match.index! + match[0].length;
  }
  out += escapeRegex(segment.slice(last));
  return out;
}

/**
 * Compile an Astro dynamic route pattern into a matcher against normalized
 * site-root paths and emitted output-file claims (case-insensitive, matching
 * `buildDocumentCatalog`'s collision keys).
 */
export function dynamicRouteMatchesTarget(route: DynamicPageRoute, targetKey: string): boolean {
  const candidate = targetKey.normalize('NFC').toLowerCase();
  const segments = route.pattern.split('/');

  const isPureRest = (segment: string) => /^\[\.\.\.[^\]]+\]$/.test(segment);

  const buildPathRegex = (segs: readonly string[]): RegExp => {
    if (segs.length === 1 && isPureRest(segs[0]!)) {
      return /^\/.*$/i;
    }
    let expr = '^';
    for (let i = 0; i < segs.length; i += 1) {
      const seg = segs[i]!;
      if (isPureRest(seg)) {
        if (i === segs.length - 1) {
          expr += '(?:\\/.*)?';
        } else {
          expr += '(?:\\/.+)?';
        }
      } else {
        expr += `\\/${compileSegmentPattern(seg)}`;
      }
    }
    expr += '$';
    return new RegExp(expr, 'i');
  };

  const urlRegex = buildPathRegex(segments);
  const trimmedCandidate = candidate === '/' ? '/' : candidate.replace(/\/+$/, '');
  if (urlRegex.test(trimmedCandidate)) return true;

  // For dynamic HTML page routes, also check their emitted output-file claims
  // (<pattern>/index.html and <pattern>.html) so e.g. `[slug].astro` vs
  // `/index.html` or `[...slug].astro` vs `/index.html` are caught.
  if (route.kind === 'page') {
    const dirIndexRegex = buildPathRegex([...segments, 'index.html']);
    if (dirIndexRegex.test(trimmedCandidate)) return true;
    const lastSeg = segments[segments.length - 1]!;
    if (!isPureRest(lastSeg)) {
      const fileHtmlRegex = buildPathRegex([...segments.slice(0, -1), `${lastSeg}.html`]);
      if (fileHtmlRegex.test(trimmedCandidate)) return true;
    }
  }

  return false;
}

/**
 * Setup-time collision and dynamic-route boundary validation.
 *
 * - Context-only mode (no enabled injected routes): imposes zero restrictions.
 * - Direct static `src/pages/` vs enabled fixed injected endpoints: fails closed.
 * - Dynamic `src/pages/` when `documents` or `sources` is enabled: fails closed.
 * - Dynamic `src/pages/` when only fixed routes are enabled: fails closed iff
 *   the dynamic pattern can match any enabled fixed URL path or emitted output
 *   file claim (such as `/index.html` for `landing`).
 */
export function assertSetupRouteBoundaries(options: {
  readonly site: string;
  readonly routes: ResolvedManifoldRoutes;
  readonly staticRoutes: readonly StaticPageRoute[];
  readonly dynamicRoutes: readonly DynamicPageRoute[];
}): void {
  const { site, routes, staticRoutes, dynamicRoutes } = options;
  const fixed = enabledFixedEndpoints(routes);
  const catalogInjection = routes.documents || routes.sources;
  if (fixed.length === 0 && !catalogInjection) return;

  const problems: string[] = [];

  // 1. Dynamic src/pages/ routes vs catalog injection (documents/sources).
  if (catalogInjection && dynamicRoutes.length > 0) {
    const enabledCatalogNames = [
      ...(routes.documents ? ['routes.documents'] : []),
      ...(routes.sources ? ['routes.sources'] : []),
    ].join(' / ');
    for (const dyn of dynamicRoutes) {
      problems.push(
        `dynamic route ${dyn.file} cannot be statically enumerated against ${enabledCatalogNames}; ` +
          'disable routes.documents / routes.sources to keep custom dynamic routes, or replace it with static routes',
      );
    }
  }

  // 2. Fixed injected endpoints vs static and dynamic src/pages/ routes.
  const fixedClaims = new Map<string, { readonly endpoint: FixedEndpointSpec; readonly display: string }>();
  for (const endpoint of fixed) {
    for (const claim of routeClaims(endpoint.path, endpoint.kind, site)) {
      fixedClaims.set(claim.key, { endpoint, display: claim.display });
    }
  }

  for (const stat of staticRoutes) {
    for (const claim of routeClaims(stat.path, stat.kind, site)) {
      const conflict = fixedClaims.get(claim.key);
      if (conflict) {
        problems.push(
          `static route ${stat.file} ("${stat.path}") collides with ${conflict.endpoint.label} on "${conflict.display}"`,
        );
        break;
      }
    }
  }

  if (!catalogInjection) {
    for (const dyn of dynamicRoutes) {
      for (const endpoint of fixed) {
        for (const claim of routeClaims(endpoint.path, endpoint.kind, site)) {
          if (dynamicRouteMatchesTarget(dyn, claim.key)) {
            problems.push(
              `dynamic route ${dyn.file} can match ${endpoint.label} on "${claim.display}"`,
            );
            break;
          }
        }
      }
    }
  }

  if (problems.length > 0) {
    throw new Error(`manifoldDocs route collision(s):\n- ${problems.join('\n- ')}`);
  }
}

/**
 * Runtime `getStaticPaths()` collision validation between published catalog
 * documents/sources and (a) enabled fixed injected endpoints plus (b) static
 * consumer `src/pages/` routes.
 */
export function assertCatalogRouteCollisions<D extends PublishedDocument>(options: {
  readonly catalog: DocumentCatalog<D>;
  readonly routes: ResolvedManifoldRoutes;
  readonly staticPageRoutes: readonly StaticPageRoute[];
}): void {
  const { catalog, routes, staticPageRoutes } = options;
  const claimed = new Map<string, { readonly owner: string; readonly display: string }>();

  for (const endpoint of enabledFixedEndpoints(routes)) {
    for (const claim of routeClaims(endpoint.path, endpoint.kind, catalog.origin)) {
      if (!claimed.has(claim.key)) {
        claimed.set(claim.key, { owner: endpoint.label, display: claim.display });
      }
    }
  }

  for (const stat of staticPageRoutes) {
    for (const claim of routeClaims(stat.path, stat.kind, catalog.origin)) {
      if (!claimed.has(claim.key)) {
        claimed.set(claim.key, { owner: `static route ${stat.file} ("${stat.path}")`, display: claim.display });
      }
    }
  }

  const problems: string[] = [];
  for (const entry of publishedDocuments(catalog)) {
    const id = `${entry.document.collection}/${entry.document.id}`;
    if (routes.documents) {
      for (const claim of routeClaims(entry.path, 'page', catalog.origin)) {
        const conflict = claimed.get(claim.key);
        if (conflict) {
          problems.push(
            `catalog document "${id}" ("${entry.path}") collides with ${conflict.owner} on "${claim.display}"`,
          );
          break;
        }
      }
    }
    if (routes.sources && entry.source) {
      for (const claim of routeClaims(entry.source.path, 'file', catalog.origin)) {
        const conflict = claimed.get(claim.key);
        if (conflict) {
          problems.push(
            `catalog source "${id}" ("${entry.source.path}") collides with ${conflict.owner} on "${claim.display}"`,
          );
          break;
        }
      }
    }
  }

  if (problems.length > 0) {
    throw new Error(`manifoldDocs catalog route collision(s):\n- ${problems.join('\n- ')}`);
  }
}
