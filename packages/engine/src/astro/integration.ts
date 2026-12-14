/**
 * Optional Astro integration (`manifoldDocs`) for documentation sites.
 *
 * Configures `site` / `base` (refusing percent-escaped prefixes before build),
 * Prism highlighting, optional caller-supplied math plugins, the
 * `virtual:manifold/docs-context` module, and strictly opt-in route injection
 * with fail-closed concrete collision detection.
 */
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import { normalizeBase, normalizePublicationPath } from '../content.js';
import {
  assertSetupRouteBoundaries,
  extractProjectRoutesFromAstro,
  resolveActivePageExtensions,
  scanConsumerPages,
} from './collisions.js';
import { hasAnyInjectedRoute, resolveManifoldRoutes } from './helpers.js';
import type { ManifoldDocsOptions, StaticPageRoute } from './types.js';

const CONTEXT_VIRTUAL_ID = 'virtual:manifold/docs-context';
const RESOLVED_CONTEXT_ID = `\0${CONTEXT_VIRTUAL_ID}`;
const STYLES_VIRTUAL_ID = 'virtual:manifold/docs-document-styles';
const RESOLVED_STYLES_ID = `\0${STYLES_VIRTUAL_ID}`;

function normalizeEntrySpecifier(entry: string, rootDir: string): string {
  if (entry.startsWith('.') || entry.startsWith('/') || entry.startsWith('src/')) {
    return resolve(rootDir, entry).replaceAll('\\', '/');
  }
  return entry;
}

function routeEntrypoint(relativeUrl: string): string {
  return fileURLToPath(new URL(relativeUrl, import.meta.url));
}

/**
 * Opt-in Astro integration for manifold documentation sites.
 *
 * When `routes` is omitted, `false`, or `{}`, zero routes are injected and zero
 * restrictions are placed on `src/pages/` (context-only mode).
 */
export function manifoldDocs(options: ManifoldDocsOptions): AstroIntegration {
  if (!options || typeof options !== 'object') {
    throw new Error('manifoldDocs requires an options object with `site`');
  }
  // Validate site origin and base eagerly so invalid / percent-escaped bases
  // fail before Astro starts building.
  normalizePublicationPath('/', options.site);
  const base = normalizeBase(options.base);
  const routes = resolveManifoldRoutes(options.routes);
  const anyRoute = hasAnyInjectedRoute(routes);

  if (anyRoute && (!options.entry || typeof options.entry !== 'string' || options.entry.trim() === '')) {
    throw new Error('manifoldDocs: enabling injected `routes` requires an `entry` module path');
  }
  if (options.math !== undefined) {
    if (
      !options.math
      || typeof options.math.unified !== 'function'
      || options.math.remarkMath === undefined
      || options.math.rehypeKatex === undefined
    ) {
      throw new Error('manifoldDocs: `math` requires `{ unified, remarkMath, rehypeKatex }`');
    }
  }

  let staticPageRoutes: readonly StaticPageRoute[] = [];

  return {
    name: '@maquinista-dev/manifold/astro',
    hooks: {
      'astro:config:setup': async ({ config, updateConfig, injectRoute }) => {
        const rootDir = fileURLToPath(config.root);
        const srcDir = fileURLToPath(config.srcDir);
        const pagesDir = join(srcDir, 'pages');

        staticPageRoutes = [];
        if (anyRoute) {
          const scanned = await scanConsumerPages(pagesDir, {
            pageExtensions: resolveActivePageExtensions(config.integrations),
          });
          assertSetupRouteBoundaries({
            site: options.site,
            routes,
            staticRoutes: scanned.staticRoutes,
            dynamicRoutes: scanned.dynamicRoutes,
          });
          staticPageRoutes = scanned.staticRoutes;
        }

        const resolvedEntry = options.entry ? normalizeEntrySpecifier(options.entry, rootDir) : undefined;
        const documentStylesheets = [...(options.documentStylesheets ?? [])];
        const sitemap = options.sitemap === true;

        const virtualPlugin = {
          name: 'manifold-docs-virtual-modules',
          resolveId(id: string) {
            if (id === CONTEXT_VIRTUAL_ID) return RESOLVED_CONTEXT_ID;
            if (id === STYLES_VIRTUAL_ID) return RESOLVED_STYLES_ID;
            return undefined;
          },
          load(id: string) {
            if (id === RESOLVED_CONTEXT_ID) {
              const entryLines = resolvedEntry
                ? [
                    `import * as __manifoldEntryModule from ${JSON.stringify(resolvedEntry)};`,
                    'export const entry = __manifoldEntryModule.default ?? __manifoldEntryModule.entry;',
                  ]
                : ['export const entry = undefined;'];
              return [
                ...entryLines,
                `export const routes = ${JSON.stringify(routes)};`,
                `export const staticPageRoutes = ${JSON.stringify(staticPageRoutes)};`,
                `export const sitemap = ${JSON.stringify(sitemap)};`,
                `export const site = ${JSON.stringify(options.site)};`,
                `export const base = ${JSON.stringify(base)};`,
              ].join('\n');
            }
            if (id === RESOLVED_STYLES_ID) {
              return [
                ...documentStylesheets.map((spec) => `import ${JSON.stringify(spec)};`),
                'export {};',
              ].join('\n');
            }
            return undefined;
          },
        };

        const markdownConfig: Record<string, unknown> = {};
        if (options.syntaxHighlight !== false) {
          markdownConfig.syntaxHighlight = options.syntaxHighlight ?? { type: 'prism', excludeLangs: ['mermaid'] };
        }
        if (options.math) {
          markdownConfig.processor = options.math.unified({
            remarkPlugins: [options.math.remarkMath, ...(options.math.remarkPlugins ?? [])],
            rehypePlugins: [options.math.rehypeKatex, ...(options.math.rehypePlugins ?? [])],
          });
        }

        updateConfig({
          site: options.site,
          base,
          ...(Object.keys(markdownConfig).length > 0 ? { markdown: markdownConfig as never } : {}),
          vite: {
            plugins: [virtualPlugin as never],
          },
        });

        if (routes.landing) {
          injectRoute({
            pattern: '/',
            entrypoint: routeEntrypoint('../../src/astro/routes/LandingRoute.astro'),
            prerender: true,
          });
        }
        if (routes.documents) {
          injectRoute({
            pattern: '/[...manifoldPath]',
            entrypoint: routeEntrypoint('../../src/astro/routes/DocumentRoute.astro'),
            prerender: true,
          });
        }
        if (routes.sources) {
          injectRoute({
            pattern: '/[...manifoldSource].md',
            entrypoint: routeEntrypoint('./routes/source-md.js'),
            prerender: true,
          });
          injectRoute({
            pattern: '/[...manifoldSource].mdx',
            entrypoint: routeEntrypoint('./routes/source-mdx.js'),
            prerender: true,
          });
        }
        if (routes.llms) {
          injectRoute({
            pattern: '/llms.txt',
            entrypoint: routeEntrypoint('./routes/llms.js'),
            prerender: true,
          });
        }
        if (routes.llmsFull) {
          injectRoute({
            pattern: '/llms-full.txt',
            entrypoint: routeEntrypoint('./routes/llms-full.js'),
            prerender: true,
          });
        }
        if (routes.robots) {
          injectRoute({
            pattern: '/robots.txt',
            entrypoint: routeEntrypoint('./routes/robots.js'),
            prerender: true,
          });
        }
      },
      'astro:routes:resolved': ({ routes: resolvedRoutes }) => {
        if (!anyRoute) return;
        const extracted = extractProjectRoutesFromAstro(resolvedRoutes);
        assertSetupRouteBoundaries({
          site: options.site,
          routes,
          staticRoutes: extracted.staticRoutes,
          dynamicRoutes: extracted.dynamicRoutes,
        });
        staticPageRoutes = extracted.staticRoutes;
      },
      'astro:config:done': ({ injectTypes }) => {
        injectTypes({
          filename: 'manifold-docs.d.ts',
          content: [
            "declare module 'virtual:manifold/docs-context' {",
            "  import type { ManifoldDocsEntry, ResolvedManifoldRoutes, StaticPageRoute } from '@maquinista-dev/manifold/astro';",
            '  export const entry: ManifoldDocsEntry | undefined;',
            '  export const routes: ResolvedManifoldRoutes;',
            '  export const staticPageRoutes: readonly StaticPageRoute[];',
            '  export const sitemap: boolean;',
            '  export const site: string;',
            '  export const base: string;',
            '}',
            '',
            "declare module 'virtual:manifold/docs-document-styles' {}",
            '',
          ].join('\n'),
        });
      },
    },
  };
}
