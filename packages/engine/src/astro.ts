/// <reference path="./astro/virtual-env.d.ts" />
/**
 * `@maquinista-dev/manifold/astro` — optional Astro integration and explicit-route
 * helpers for documentation sites.
 *
 * Additive subpath sitting outside the five I/O-free core subpaths
 * (`/content`, `/metadata`, `/render`, `/surfaces`, `/verify`), which never
 * import it.
 */
export type {
  CreateDocumentPagePropsOptions,
  CreateLandingPropsOptions,
  CreateSurfaceHandlersOptions,
  DocumentLayoutProps,
  DocumentPage,
  DynamicPageRoute,
  Landing,
  LandingProps,
  Link,
  ManifoldDocsEntry,
  ManifoldDocsLayout,
  ManifoldDocsOptions,
  ManifoldLoadedSite,
  ManifoldMathOption,
  ManifoldRoutesConfig,
  ManifoldRoutesOption,
  PageHead,
  ResolvedManifoldRoutes,
  ResourceLink,
  StaticPageRoute,
  ThemeComponents,
} from './astro/types.js';

export {
  assertEntrySiteMatches,
  catalogPathToRestParam,
  catalogSourcePathToRestParam,
  createDocumentPageProps,
  createLandingProps,
  createSurfaceHandlers,
  expectedFixedSurfaces,
  hasAnyInjectedRoute,
  resolveManifoldRoutes,
} from './astro/helpers.js';

export {
  assertCatalogRouteCollisions,
  assertSetupRouteBoundaries,
  classifyPagesFile,
  dynamicRouteMatchesTarget,
  enabledFixedEndpoints,
  routeClaims,
  scanConsumerPages,
} from './astro/collisions.js';

export { manifoldDocs } from './astro/integration.js';
