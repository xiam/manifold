declare module 'virtual:manifold/docs-context' {
  import type {
    ManifoldDocsEntry,
    ResolvedManifoldRoutes,
    StaticPageRoute,
  } from './types.js';

  export const entry: ManifoldDocsEntry | undefined;
  export const routes: ResolvedManifoldRoutes;
  export const staticPageRoutes: readonly StaticPageRoute[];
  export const sitemap: boolean;
  export const site: string;
  export const base: string;
}

declare module 'virtual:manifold/docs-document-styles' {}
