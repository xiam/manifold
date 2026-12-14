/**
 * Thin explicit-route and page-prop helpers for Astro documentation sites.
 *
 * Shared directly by both explicit `src/pages/*` routes and injected
 * `manifoldDocs` routes so machine surfaces and page props stay byte-identical.
 */
import type { APIContext, APIRoute } from 'astro';
import {
  adjacentDocuments,
  breadcrumbs,
  findDocument,
  joinBase,
  normalizeBase,
  publishedDocuments,
  tableOfContents,
  type DocumentIdentity,
  type PublishedDocument,
  type SourceExtension,
} from '../content.js';
import { buildDocumentDiscovery, composePageTitle, type DocumentSchemaType } from '../metadata.js';
import {
  renderDocumentLlmsFull,
  renderDocumentLlmsIndex,
  renderDocumentSource,
  renderRobots,
} from '../surfaces.js';
import type { DocumentPage, LandingProps, PageHead } from '../themes.js';
import type {
  CreateDocumentPagePropsOptions,
  CreateLandingPropsOptions,
  CreateSurfaceHandlersOptions,
  ManifoldRoutesOption,
  ResolvedManifoldRoutes,
} from './types.js';

/** Normalize `routes` opt-in configuration. Omitted, `false`, or `{}` enables zero routes. */
export function resolveManifoldRoutes(routes?: ManifoldRoutesOption): ResolvedManifoldRoutes {
  if (routes === true) {
    return { landing: true, documents: true, sources: true, llms: true, llmsFull: true, robots: true };
  }
  if (!routes || typeof routes !== 'object') {
    return { landing: false, documents: false, sources: false, llms: false, llmsFull: false, robots: false };
  }
  return {
    landing: routes.landing === true,
    documents: routes.documents === true,
    sources: routes.sources === true,
    llms: routes.llms === true,
    llmsFull: routes.llmsFull === true,
    robots: routes.robots === true,
  };
}

/** True when at least one injected route is enabled. */
export function hasAnyInjectedRoute(routes: ResolvedManifoldRoutes): boolean {
  return routes.landing || routes.documents || routes.sources || routes.llms || routes.llmsFull || routes.robots;
}

/**
 * Fixed dist-relative surfaces expected for a given `routes` configuration
 * (aligns directly with `ManifoldVerifyConfig.fixedSurfaces`).
 */
export function expectedFixedSurfaces(
  routes: ManifoldRoutesOption | undefined,
  options: { readonly sitemap?: boolean } = {},
): string[] {
  const resolved = resolveManifoldRoutes(routes);
  const out: string[] = [];
  if (resolved.landing) out.push('index.html');
  if (resolved.llms) out.push('llms.txt');
  if (resolved.llmsFull) out.push('llms-full.txt');
  if (resolved.robots) out.push('robots.txt');
  if (options.sitemap) out.push('sitemap-index.xml', 'sitemap-0.xml');
  return out;
}

function defaultCollectionTitle(collection: string): string {
  return collection.length === 0 ? collection : collection[0]!.toUpperCase() + collection.slice(1);
}

function buildPageHead(options: {
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly type: DocumentSchemaType;
  readonly document: Pick<PublishedDocument, 'title' | 'description' | 'updatedDate'>;
  readonly site: CreateLandingPropsOptions['site'];
  readonly organization?: CreateLandingPropsOptions['organization'];
}): PageHead {
  const { path, title, description, type, document, site, organization } = options;
  return {
    documentTitle: composePageTitle(title, site.title),
    description,
    discovery: buildDocumentDiscovery({
      page: { url: new URL(joinBase(site.base, path), site.site), title, description },
      structuredData: { type, document, ...(organization ? { organization } : {}) },
      site,
    }),
  };
}

/**
 * Build typed `DocumentPage` props (`@maquinista-dev/manifold/themes`) from an
 * admitted catalog, navigation tree, document identity, and rendered headings.
 */
export function createDocumentPageProps<D extends PublishedDocument = PublishedDocument>(
  options: CreateDocumentPagePropsOptions<D>,
): DocumentPage<D> {
  const {
    catalog,
    navigation,
    identity,
    headings,
    site,
    organization,
    collectionTitles,
    schemaTypes,
    defaultSchemaType = 'TechArticle',
    toc = { minDepth: 2, maxDepth: 3 },
  } = options;

  const entry = findDocument(catalog, identity);
  if (!entry) throw new Error(`${identity.collection}/${identity.id}: not in the catalog`);
  const doc = entry.document;
  const { previous, next } = adjacentDocuments(navigation, identity);

  const titleOf = (href: string): string => {
    try {
      const url = new URL(href, new URL(entry.path, catalog.origin));
      const path = url.origin === catalog.origin ? url.pathname : href;
      for (const collection of catalog.collections) {
        for (const candidate of collection.documents) {
          if (candidate.path === path) return candidate.document.title;
        }
      }
      for (const resource of catalog.resources) {
        if (resource.kind === 'local' && resource.path === path) return resource.title ?? resource.id;
      }
    } catch {
      // Leave unparseable strings verbatim for downstream reference checks.
    }
    return href;
  };

  let rawRelated: readonly string[];
  if (options.related !== undefined) {
    rawRelated = options.related;
  } else if (options.relatedOf !== undefined) {
    rawRelated = options.relatedOf(doc);
  } else {
    const candidate = (doc as { related?: unknown }).related;
    rawRelated = Array.isArray(candidate) && candidate.every((item) => typeof item === 'string') ? candidate : [];
  }

  const schemaType = schemaTypes?.[doc.collection] ?? defaultSchemaType;
  const collectionTitle = collectionTitles?.[doc.collection] ?? defaultCollectionTitle(doc.collection);

  return {
    head: buildPageHead({
      path: entry.path,
      title: doc.title,
      description: doc.description,
      type: schemaType,
      document: doc,
      site,
      organization,
    }),
    site,
    title: doc.title,
    description: doc.description,
    collectionTitle,
    ...(doc.updatedDate ? { updated: doc.updatedDate.toISOString().slice(0, 10) } : {}),
    path: entry.path,
    navigation: navigation.items,
    breadcrumbs: breadcrumbs(navigation, identity),
    ...(previous ? { previous: { label: previous.label, href: previous.href } } : {}),
    ...(next ? { next: { label: next.label, href: next.href } } : {}),
    toc: tableOfContents([...headings], toc),
    resources: entry.resources.map((resource) =>
      resource.kind === 'local'
        ? { label: resource.title ?? resource.id, href: resource.path, mediaType: resource.mediaType, external: false }
        : { label: resource.title ?? resource.id, href: resource.url, mediaType: resource.mediaType, external: true },
    ),
    related: rawRelated.map((href) => ({ label: titleOf(href), href })),
    ...(entry.source ? { sourceHref: entry.source.path } : {}),
  };
}

function composeLandingTitle(landingTitle: string, siteTitle: string): string {
  const trimmedLanding = landingTitle.trim();
  const trimmedSite = siteTitle.trim();
  if (trimmedLanding === '' || trimmedLanding === trimmedSite) {
    return trimmedSite;
  }
  if (trimmedLanding.startsWith(`${trimmedSite} — `)) {
    return trimmedLanding;
  }
  return composePageTitle(trimmedLanding, trimmedSite);
}

/**
 * Build typed `LandingProps` (`@maquinista-dev/manifold/themes`) with
 * `buildDocumentDiscovery` metadata.
 */
export function createLandingProps(options: CreateLandingPropsOptions): LandingProps {
  const { landing, site, organization, schemaType = 'WebPage', path = '/' } = options;
  const landingDocumentTitle = composeLandingTitle(landing.title, site.title);
  const head = buildPageHead({
    path,
    title: landing.title,
    description: landing.description,
    type: schemaType,
    document: landing,
    site,
    organization,
  });
  return {
    head: {
      ...head,
      documentTitle: landingDocumentTitle,
      discovery: {
        ...head.discovery,
        openGraph: {
          ...head.discovery.openGraph,
          title: landingDocumentTitle,
        },
      },
    },
    landing,
    site,
  };
}

function decodeCatalogSegments(rawPath: string, value: string): string {
  const decoded = value
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join('/');
  if (decoded.includes('%')) {
    throw new Error(
      `catalog path "${rawPath}" contains a literal "%" character (${JSON.stringify(decoded)}); ` +
        'Astro decodes generated static route pathnames with decodeURI, so a literal "%" would double-decode or collide with another route\'s props. ' +
        'Remove literal "%" characters from the catalog path.',
    );
  }
  const nfc = decoded.normalize('NFC');
  if (decoded !== nfc) {
    throw new Error(
      `catalog path "${rawPath}" contains non-NFC Unicode (${JSON.stringify(decoded)}); ` +
        `Astro normalizes static route parameters to NFC (${JSON.stringify(nfc)}), ` +
        'which would emit files that disagree with canonical percent-encoded URLs. Spell the catalog path in NFC.',
    );
  }
  return decoded;
}

const ASTRO_STATUS_CODE_SEGMENTS = new Set(['404', '500', '3xx']);

/**
 * Convert an admitted catalog document path (e.g. `"/manual/getting-started/installing/"`
 * or `"/caf%C3%A9/"`) into the decoded rest-parameter value Astro 7.4.1 expects
 * for `/[...manifoldPath]`. Refuses non-NFC Unicode spellings, literal `%`, and
 * Astro-reserved status-code paths (`/404/`, `/500/`, `/3xx/`) because Astro
 * writes status pages as `<name>.html` instead of `<name>/index.html`.
 */
export function catalogPathToRestParam(path: string): string | undefined {
  const trimmed = path.replace(/^\/+/, '').replace(/\/+$/, '');
  if (trimmed === '') return undefined;
  const decoded = decodeCatalogSegments(path, trimmed);
  if (ASTRO_STATUS_CODE_SEGMENTS.has(decoded)) {
    throw new Error(
      `catalog path "${path}" is reserved by Astro's status-code pages ("/${decoded}.html"); ` +
        `Astro emits "${decoded}.html" instead of "${decoded}/index.html", which disagrees with the catalog directory URL. ` +
        'Choose a non-status catalog path for this document.',
    );
  }
  return decoded;
}

/**
 * Convert an admitted catalog source path (e.g. `"/guide/custom-slug.md"` or
 * `"/caf%C3%A9.md"`) into the decoded rest-parameter value Astro 7.4.1 expects
 * for `/[...manifoldSource].md` (or `.mdx`). Refuses non-NFC Unicode spellings
 * because Astro normalizes route parameters to NFC when emitting files.
 */
export function catalogSourcePathToRestParam(path: string, extension: SourceExtension): string {
  if (!path.startsWith('/') || !path.endsWith(extension)) {
    throw new Error(`catalog source path "${path}" does not end with "${extension}"`);
  }
  const stem = path.slice(1, -extension.length);
  if (stem === '' || stem.endsWith('/') || stem.startsWith('/') || stem.includes('//')) {
    throw new Error(
      `catalog source path "${path}" has an empty filename stem before "${extension}"; ` +
        `Astro's [...manifoldSource]${extension} route cannot preserve a bare "${extension}" segment without stripping the trailing slash. ` +
        `Spell the source path with a non-empty filename before "${extension}".`,
    );
  }
  return decodeCatalogSegments(path, stem);
}

/**
 * Verify that `entry.site` agrees with `manifoldDocs({ site, base })` so Astro
 * URLs and machine surfaces can never silently drift.
 */
export function assertEntrySiteMatches(
  entrySite: { readonly site: string; readonly base?: string },
  integrationSite: string,
  integrationBase: string,
): void {
  const entryOrigin = new URL(entrySite.site).origin;
  const expectedOrigin = new URL(integrationSite).origin;
  if (entryOrigin !== expectedOrigin) {
    throw new Error(
      `manifoldDocs: entry.site.site (${JSON.stringify(entrySite.site)}) disagrees with manifoldDocs site (${JSON.stringify(integrationSite)})`,
    );
  }
  const entryBase = normalizeBase(entrySite.base);
  const expectedBase = normalizeBase(integrationBase);
  if (entryBase !== expectedBase) {
    throw new Error(
      `manifoldDocs: entry.site.base (${JSON.stringify(entryBase)}) disagrees with manifoldDocs base (${JSON.stringify(expectedBase)})`,
    );
  }
}

/**
 * Build ready-to-export Astro endpoint handlers for `llms.txt`, `llms-full.txt`,
 * `robots.txt`, and `.md`/`.mdx` raw sources.
 *
 * Explicitly binds `components: ComponentRegistry` into `llmsFull` so MDX
 * component text fallbacks are always applied.
 */
export function createSurfaceHandlers<D extends PublishedDocument = PublishedDocument>(
  options: CreateSurfaceHandlersOptions<D>,
) {
  const { loadSite, site, components, collectionTitles, robotsPreamble } = options;
  if (!components || typeof components !== 'object') {
    throw new Error('createSurfaceHandlers requires `components` (ComponentRegistry)');
  }
  const titles = collectionTitles ? { ...collectionTitles } : undefined;
  const preamble = robotsPreamble ? [...robotsPreamble] : undefined;

  const source = (format: SourceExtension) => {
    const GET: APIRoute = async (context: APIContext): Promise<Response> => {
      const props = (context as { readonly props?: unknown }).props;
      const identity = (props as { readonly identity?: DocumentIdentity } | undefined)?.identity;
      if (!identity || typeof identity.collection !== 'string' || typeof identity.id !== 'string') {
        throw new Error('source route: missing props.identity');
      }
      const { catalog } = await loadSite();
      const entry = findDocument(catalog, identity);
      if (!entry) throw new Error(`source route: document "${identity.collection}/${identity.id}" vanished from the catalog`);
      return renderDocumentSource(entry);
    };
    return {
      async getStaticPaths() {
        const { catalog } = await loadSite();
        return publishedDocuments(catalog)
          .filter((entry) => entry.source !== undefined && entry.document.sourceFormat === format)
          .map((entry) => ({
            params: {
              manifoldSource: catalogSourcePathToRestParam(entry.source!.path, format),
              collection: entry.document.collection,
              id: entry.document.id,
            },
            props: { identity: { collection: entry.document.collection, id: entry.document.id } satisfies DocumentIdentity },
          }));
      },
      GET,
    };
  };

  return {
    llms: {
      async GET(): Promise<Response> {
        const { catalog } = await loadSite();
        return renderDocumentLlmsIndex({ catalog, site, ...(titles ? { collectionTitles: titles } : {}) });
      },
    },
    llmsFull: {
      async GET(): Promise<Response> {
        const { catalog } = await loadSite();
        return renderDocumentLlmsFull({
          catalog,
          site,
          registry: components,
          ...(titles ? { collectionTitles: titles } : {}),
        });
      },
    },
    robots: {
      GET(): Response {
        return renderRobots({ site, ...(preamble ? { preamble } : {}) });
      },
    },
    source,
    mdSource: source('.md'),
    mdxSource: source('.mdx'),
  };
}
