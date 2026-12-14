/**
 * Shared types for `@maquinista-dev/manifold/astro`.
 *
 * Imports page-prop types directly from `@maquinista-dev/manifold/themes`
 * (zero duplicated presentation prop definitions).
 */
import type { MarkdownHeading } from 'astro';
import type {
  DocumentCatalog,
  DocumentIdentity,
  Navigation,
  PublishedDocument,
} from '../content.js';
import type { DocumentSchemaType, OrganizationIdentity } from '../metadata.js';
import type { ComponentRegistry } from '../render.js';
import type { PublishingSite } from '../surfaces.js';
import type {
  DocumentLayoutProps,
  DocumentPage,
  Landing,
  LandingProps,
  Link,
  PageHead,
  ResourceLink,
  ThemeComponents,
} from '../themes.js';

export type {
  DocumentLayoutProps,
  DocumentPage,
  Landing,
  LandingProps,
  Link,
  PageHead,
  ResourceLink,
  ThemeComponents,
};

/** Result of a consumer's `loadSite()` function (collections + catalog + navigation). */
export type ManifoldLoadedSite<
  D extends PublishedDocument = PublishedDocument,
  E = unknown,
> = {
  readonly catalog: DocumentCatalog<D>;
  readonly navigation: Navigation<D>;
  /** Astro collection entries keyed by `${collection}/${id}` for `render(entry)`. */
  readonly entries: ReadonlyMap<string, E>;
};

/** Presentation layouts and MDX components handed to injected routes. */
export type ManifoldDocsLayout = {
  readonly DocumentLayout: unknown;
  readonly Landing?: unknown;
  readonly mdxComponents?: Readonly<Record<string, unknown>>;
};

/**
 * Typed consumer entry module contract surfaced via `virtual:manifold/docs-context`.
 *
 * `components: ComponentRegistry` is required so both `createSurfaceHandlers`
 * and the injected `llmsFull` route always receive the consumer's MDX text
 * fallbacks.
 */
export type ManifoldDocsEntry<
  D extends PublishedDocument = PublishedDocument,
  E = unknown,
> = {
  readonly site: PublishingSite;
  readonly organization?: OrganizationIdentity;
  readonly loadSite: () => Promise<ManifoldLoadedSite<D, E>>;
  readonly components: ComponentRegistry;
  readonly collectionTitles?: Readonly<Record<string, string>>;
  readonly schemaTypes?: Readonly<Record<string, DocumentSchemaType>>;
  readonly defaultSchemaType?: DocumentSchemaType;
  readonly landing?: Landing;
  readonly layout?: ManifoldDocsLayout;
  readonly robotsPreamble?: readonly string[];
  readonly toc?: { readonly minDepth?: number; readonly maxDepth?: number };
  readonly relatedOf?: (document: D) => readonly string[];
};

/** Selective opt-in flags for injected documentation routes. */
export type ManifoldRoutesConfig = {
  readonly landing?: boolean;
  readonly documents?: boolean;
  readonly sources?: boolean;
  readonly llms?: boolean;
  readonly llmsFull?: boolean;
  readonly robots?: boolean;
};

/** Route opt-in option: `false`/omitted/`{}` injects zero routes; `true` enables all six. */
export type ManifoldRoutesOption = boolean | ManifoldRoutesConfig;

/** Normalized boolean map of all six standard routes. */
export type ResolvedManifoldRoutes = {
  readonly landing: boolean;
  readonly documents: boolean;
  readonly sources: boolean;
  readonly llms: boolean;
  readonly llmsFull: boolean;
  readonly robots: boolean;
};

/** Caller-supplied mathematics pipeline (zero extra peer dependencies). */
export type ManifoldMathOption = {
  /**
   * Caller-supplied `unified` factory (such as `unified` from
   * `@astrojs/markdown-remark`). Typed permissively on options so real
   * Astro/remark/rehype factories pass strict checking without casts or extra
   * peer dependencies.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly unified: (options?: any) => any;
  readonly remarkMath: unknown;
  readonly rehypeKatex: unknown;
  readonly remarkPlugins?: readonly unknown[];
  readonly rehypePlugins?: readonly unknown[];
};

/** Options for the optional `manifoldDocs()` Astro integration. */
export type ManifoldDocsOptions = {
  readonly site: string;
  readonly base?: string;
  /** Consumer entry module path (relative to Astro root) or specifier exporting `ManifoldDocsEntry`. */
  readonly entry?: string;
  /** Opt-in route injection. Omitted, `false`, or `{}` injects zero routes. */
  readonly routes?: ManifoldRoutesOption;
  /** Optional caller-supplied `unified` + `remark-math` + `rehype-katex` configuration. */
  readonly math?: ManifoldMathOption;
  /**
   * Syntax highlighting configuration passed to `markdown.syntaxHighlight`.
   * Defaults to `{ type: 'prism', excludeLangs: ['mermaid'] }`. Pass `false` to
   * leave Astro's `markdown.syntaxHighlight` untouched.
   */
  readonly syntaxHighlight?: false | Record<string, unknown>;
  /** Optional stylesheet specifiers imported by injected document pages (e.g., `'katex/dist/katex.min.css'`). */
  readonly documentStylesheets?: readonly string[];
  /** Whether the site also emits sitemap surfaces (`expectedFixedSurfaces` alignment). */
  readonly sitemap?: boolean;
};

/** Static `src/pages/` route record serialized into `virtual:manifold/docs-context`. */
export type StaticPageRoute = {
  readonly file: string;
  readonly kind: 'page' | 'file';
  readonly path: string;
};

/** Dynamic `src/pages/` route record inspected at setup time. */
export type DynamicPageRoute = {
  readonly file: string;
  readonly kind: 'page' | 'file';
  readonly pattern: string;
};

export type CreateDocumentPagePropsOptions<D extends PublishedDocument = PublishedDocument> = {
  readonly catalog: DocumentCatalog<D>;
  readonly navigation: Navigation<D>;
  readonly identity: DocumentIdentity;
  readonly headings: readonly MarkdownHeading[];
  readonly site: PublishingSite;
  readonly organization?: OrganizationIdentity;
  readonly collectionTitles?: Readonly<Record<string, string>>;
  readonly schemaTypes?: Readonly<Record<string, DocumentSchemaType>>;
  readonly defaultSchemaType?: DocumentSchemaType;
  readonly toc?: { readonly minDepth?: number; readonly maxDepth?: number };
  readonly related?: readonly string[];
  readonly relatedOf?: (document: D) => readonly string[];
};

export type CreateLandingPropsOptions = {
  readonly landing: Landing;
  readonly site: PublishingSite;
  readonly organization?: OrganizationIdentity;
  readonly schemaType?: DocumentSchemaType;
  readonly path?: string;
};

export type CreateSurfaceHandlersOptions<D extends PublishedDocument = PublishedDocument> = {
  readonly loadSite: () => Promise<{ readonly catalog: DocumentCatalog<D> }>;
  readonly site: PublishingSite;
  readonly components: ComponentRegistry;
  readonly collectionTitles?: Readonly<Record<string, string>>;
  readonly robotsPreamble?: readonly string[];
};
