/**
 * Node-loadable post-build verification runner for documentation sites
 * (`manifold verify` and `verifyDocumentSite`).
 *
 * Consumes a consumer's `ManifoldVerifyConfig` (imported from the consumer's
 * pure non-Astro modules, e.g. `manifold.verify.ts`), so Astro and the Node
 * CLI agree on every catalog URL, schema, and structured reference by
 * construction — with zero copied verifier scripts and zero silent skips.
 */
import { existsSync, readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createProcessor } from '@mdx-js/mdx';
import { Parser } from 'htmlparser2';
import remarkMath from 'remark-math';
import { parse as parseYaml } from 'yaml';
import {
  draftDocuments,
  joinBase,
  publishedDocuments,
  type DocumentCatalog,
  type DocumentEntry,
  type Navigation,
  type PublishedDocument,
} from '../content.js';
import type { ComponentRegistry } from '../render.js';
import {
  catalogOutputsEmitted,
  draftOutputsAbsent,
  navigationReferences,
  referenceTargetsResolve,
  type Finding,
  type StructuredReference,
} from '../verify.js';
import {
  activeElementIds,
  authoredRegions,
  collapse,
  diagramFindings,
  svgAssetFindings,
  typstProvenanceFindings,
  type ExpectedDiagram,
} from './diagrams.js';
import { lockFindings, specFindings, type FigureLock, type FigureSpec } from './figures.js';
import { imageFindings, machineNeedles, type ExpectedImage } from './images.js';
import { mathFindings, type ExpectedFormula, type MathLiteralControl } from './typeset-math.js';

export class VerifyConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VerifyConfigError';
  }
}

export type SchemaParser<T = DocumentEntry['data']> = {
  readonly parse: (input: unknown) => T;
};

export type PageMathExpectation = {
  readonly formulas?: readonly ExpectedFormula[];
  readonly literals?: readonly MathLiteralControl[];
};

export type ManifoldVerifyConfig<
  C extends string = string,
  E extends DocumentEntry = DocumentEntry,
  D extends PublishedDocument = PublishedDocument,
> = {
  /** Content collection directory names under `src/content/`. */
  readonly collections: readonly C[];
  /** Frontmatter Zod schema (same schema `src/content.config.ts` uses). */
  readonly schema: SchemaParser<E['data']>;
  /** Pure catalog builder (same function Astro's `loadSite` calls). */
  readonly buildCatalog: (entries: Record<C, readonly E[]>) => DocumentCatalog<D>;
  /** Pure navigation builder over the admitted catalog. */
  readonly buildNavigation: (catalog: DocumentCatalog<D>) => Navigation<D>;
  /** Consumer MDX component text-fallback registry (`@maquinista-dev/manifold/render`). */
  readonly components: ComponentRegistry;
  /** Explicitly declared fixed output files expected in `dist/` (e.g. `llms.txt`, `robots.txt`). */
  readonly fixedSurfaces: readonly string[];
  /** Optional extra structured references (e.g. `related:` entries and landing links). */
  readonly references?: (catalog: DocumentCatalog<D>, navigation: Navigation<D>) => readonly StructuredReference[];
  /** Optional strings that must appear in `index.html` when `index.html` is in `fixedSurfaces`. */
  readonly landingCopy?: readonly string[];
  /** MDX component props checked as HTML attributes rather than rendered prose text. */
  readonly attributeProps?: Readonly<Record<string, readonly string[]>>;
  /** Optional strict per-page mathematics manifest. Omit for automatic structural mode. */
  readonly mathematics?: Readonly<Record<string, PageMathExpectation>>;
  /** Optional strict per-page diagrams manifest. Omit for automatic structural mode. */
  readonly diagrams?: Readonly<Record<string, readonly ExpectedDiagram[]>>;
  /** Optional strict per-page local images manifest. Omit for automatic structural mode. */
  readonly images?: Readonly<Record<string, readonly ExpectedImage[]>>;
  /** Optional Typst figure provenance settings (auto-enabled when `figures/figures.json` + `figures/lock.json` exist). */
  readonly figures?: { readonly enabled?: boolean; readonly normalizerPath?: string };
  /** Optional override for content root relative to `root` (default: `src/content`). */
  readonly contentDir?: string;
  /** Optional custom entry ID generator matching Astro's `glob({ generateId })`. */
  readonly generateId?: (options: { entry: string; data: Record<string, unknown> }) => string;
};

export type VerifyDocumentSiteOptions<C extends string = string, E extends DocumentEntry = DocumentEntry> = {
  readonly root: string;
  readonly distDir?: string;
  /** Pre-loaded entries (skips reading `src/content/` from disk; useful for tests). */
  readonly entries?: Record<C, readonly E[]>;
};

export type VerifyDocumentSiteResult = {
  readonly findings: Finding[];
  readonly summary: {
    readonly published: number;
    readonly drafts: number;
    readonly references: number;
    readonly files: number;
  };
};

const DEFAULT_ATTRIBUTE_PROPS: Readonly<Record<string, readonly string[]>> = {
  Diagram: ['src', 'alt'],
  Figure: ['alt'],
};

const DEFAULT_CONFIG_CANDIDATES = ['manifold.verify.ts', 'manifold.verify.mts', 'manifold.verify.mjs', 'manifold.verify.js'] as const;

async function walkFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) out.push(relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'));
  }
  return out.sort();
}

const fallbackGithubSlug = (segment: string): string =>
  segment
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{Nd}\p{Pc} -]/gu, '')
    .replace(/ /g, '-');

const sluggerCache = new Map<string, (segment: string) => string>();

function resolveAstroSlugger(root?: string): (segment: string) => string {
  const cacheKey = root ? resolve(root) : '';
  const cached = sluggerCache.get(cacheKey);
  if (cached) return cached;

  const tryFrom = (anchor: string): ((segment: string) => string) | undefined => {
    try {
      const req = createRequire(anchor);
      const astroPkg = req.resolve('astro/package.json');
      const astroReq = createRequire(astroPkg);
      const mod = astroReq('github-slugger') as { slug?: (value: string) => string };
      if (typeof mod?.slug === 'function') return mod.slug;
    } catch {
      // Fall through to next resolution anchor.
    }
    return undefined;
  };

  const resolved =
    (root ? tryFrom(join(resolve(root), 'package.json')) : undefined) ??
    tryFrom(import.meta.url) ??
    fallbackGithubSlug;
  sluggerCache.set(cacheKey, resolved);
  return resolved;
}

/**
 * Compute the default Astro 7 `glob()` loader entry ID from relative path and
 * raw frontmatter, using the installed `astro` peer's exact `github-slugger`.
 */
export function astroEntryId(
  entry: string,
  rawData: Readonly<Record<string, unknown>> = {},
  options: { readonly root?: string } = {},
): string {
  if (rawData.slug) return String(rawData.slug);
  const githubSlug = resolveAstroSlugger(options.root);
  const withoutExt = entry.replace(/\.mdx?$/, '');
  return withoutExt
    .split('/')
    .map((segment) => githubSlug(segment))
    .join('/')
    .replace(/\/index$/, '');
}

/**
 * Load Markdown/MDX collection entries from `<root>/src/content/<collection>`
 * matching Astro's `glob` loader semantics (`id`, `filePath`, `body`, `data`).
 */
export async function loadMarkdownCollections<C extends string, TData extends DocumentEntry['data'] = DocumentEntry['data']>({
  root,
  collections,
  schema,
  contentDir = 'src/content',
  generateId,
}: {
  root: string;
  collections: readonly C[];
  schema: SchemaParser<TData>;
  contentDir?: string;
  generateId?: (options: { entry: string; data: Record<string, unknown> }) => string;
}): Promise<Record<C, (DocumentEntry & { data: TData })[]>> {
  const entries = {} as Record<C, (DocumentEntry & { data: TData })[]>;
  for (const collection of collections) {
    const base = join(root, contentDir, collection);
    entries[collection] = [];
    if (!existsSync(base)) {
      throw new VerifyConfigError(`collection directory ${contentDir}/${collection} does not exist under ${root}`);
    }
    for (const rel of await walkFiles(base)) {
      if (rel.split('/').some((segment) => segment.startsWith('.'))) continue;
      const ext = /\.mdx?$/.exec(rel)?.[0];
      if (!ext) continue;
      const raw = await readFile(join(base, rel), 'utf8');
      // Match Astro 7.4.1's YAML frontmatter fence admission: optional UTF-8 BOM,
      // optional leading whitespace/blank lines, and optional trailing horizontal spaces on fences.
      const normalized = raw.replace(/^\uFEFF/, '');
      const match = /(?:^|^\s*\r?\n)---[ \t]*(\r?\n[\s\S]*?\r?\n|\r?\n)---[ \t]*(?:\r?\n|$)/.exec(normalized);
      if (!match) throw new VerifyConfigError(`${contentDir}/${collection}/${rel}: no frontmatter`);
      const rawData = ((parseYaml(match[1]) ?? {}) as Record<string, unknown>);
      const id = generateId ? String(generateId({ entry: rel, data: rawData })) : astroEntryId(rel, rawData, { root });
      entries[collection].push({
        id,
        filePath: `${contentDir}/${collection}/${rel}`,
        body: normalized.slice(match.index + match[0].length),
        data: schema.parse(rawData),
      });
    }
  }
  return entries;
}

/** Validate a `ManifoldVerifyConfig` fail-closed before running any verification check. */
export function validateVerifyConfig(config: unknown, source = 'verify config'): asserts config is ManifoldVerifyConfig {
  if (!config || typeof config !== 'object') {
    throw new VerifyConfigError(`${source}: expected a ManifoldVerifyConfig object`);
  }
  const c = config as Record<string, unknown>;
  const missing: string[] = [];
  if (!Array.isArray(c.collections) || c.collections.length === 0 || !c.collections.every((x) => typeof x === 'string' && x.length > 0)) {
    missing.push('collections (non-empty string[])');
  }
  if (!c.schema || typeof (c.schema as SchemaParser).parse !== 'function') {
    missing.push('schema ({ parse })');
  }
  if (typeof c.buildCatalog !== 'function') missing.push('buildCatalog (function)');
  if (typeof c.buildNavigation !== 'function') missing.push('buildNavigation (function)');
  if (!c.components || typeof c.components !== 'object') missing.push('components (ComponentRegistry)');
  if (!Array.isArray(c.fixedSurfaces) || !c.fixedSurfaces.every((x) => typeof x === 'string' && x.length > 0)) {
    missing.push('fixedSurfaces (string[])');
  }
  if (missing.length > 0) {
    throw new VerifyConfigError(
      `${source}: missing or invalid required field(s): ${missing.join(', ')}. ` +
        'Supply a Node-loadable manifold.verify.ts (or --config <path>) exporting ManifoldVerifyConfig.',
    );
  }
}

/**
 * Discover and load a consumer's `ManifoldVerifyConfig` from `configPath` or
 * `<root>/manifold.verify.{ts,mts,mjs,js}`. Throws `VerifyConfigError` if missing
 * or invalid — never silently skips verification checks.
 */
export async function loadVerifyConfig({
  root,
  configPath,
}: {
  root: string;
  configPath?: string;
}): Promise<{ path: string; config: ManifoldVerifyConfig }> {
  const absRoot = resolve(root);
  let target: string | undefined;
  if (configPath !== undefined) {
    target = resolve(absRoot, configPath);
    if (!existsSync(target)) {
      throw new VerifyConfigError(`verify config not found at ${target} (passed via --config)`);
    }
  } else {
    for (const name of DEFAULT_CONFIG_CANDIDATES) {
      const candidate = join(absRoot, name);
      if (existsSync(candidate)) {
        target = candidate;
        break;
      }
    }
    if (!target) {
      throw new VerifyConfigError(
        `no verify config found in ${absRoot} (looked for ${DEFAULT_CONFIG_CANDIDATES.join(', ')}). ` +
          'Create manifold.verify.ts exporting ManifoldVerifyConfig or pass --config <path>.',
      );
    }
  }
  let loaded: Record<string, unknown>;
  try {
    loaded = (await import(pathToFileURL(target).href)) as Record<string, unknown>;
  } catch (error) {
    throw new VerifyConfigError(`failed to load verify config ${target}: ${(error as Error).message}`);
  }
  const raw = loaded.default ?? loaded.verifyConfig ?? loaded.config;
  const resolved = typeof raw === 'function' ? await (raw as () => unknown)() : raw;
  validateVerifyConfig(resolved, target);
  return { path: target, config: resolved };
}

const mdxProcessor = createProcessor({ remarkPlugins: [remarkMath] });

type MdxAstNode = {
  type?: string;
  name?: string;
  attributes?: { type?: string; name?: string; value?: unknown }[];
  children?: MdxAstNode[];
};

function mdxComponentProps(body: string): [string, string, string][] {
  const out: [string, string, string][] = [];
  const tree = mdxProcessor.parse(body) as MdxAstNode;
  const visit = (node: MdxAstNode): void => {
    if (
      (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') &&
      typeof node.name === 'string' &&
      /^[A-Z]/.test(node.name)
    ) {
      for (const attr of node.attributes ?? []) {
        if (attr.type === 'mdxJsxAttribute' && typeof attr.name === 'string' && typeof attr.value === 'string') {
          out.push([node.name, attr.name, attr.value]);
        }
      }
    }
    for (const child of node.children ?? []) visit(child);
  };
  visit(tree);
  return out;
}

function regionElementAttributes(regionHtml: string): Record<string, string>[] {
  const elements: Record<string, string>[] = [];
  let templateDepth = 0;
  const parser = new Parser(
    {
      onopentag(rawName, attribs) {
        if (rawName.toLowerCase() === 'template') {
          templateDepth += 1;
          return;
        }
        if (templateDepth > 0) return;
        elements.push({ ...attribs });
      },
      onclosetag(rawName) {
        if (rawName.toLowerCase() === 'template' && templateDepth > 0) templateDepth -= 1;
      },
    },
    { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
  );
  parser.write(regionHtml);
  parser.end();
  return elements;
}

const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'dd', 'details', 'dialog', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
  'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot',
  'th', 'thead', 'tr', 'ul',
]);

function activeRegionText(regionHtml: string): string {
  const chunks: string[] = [];
  let inertDepth = 0;
  const parser = new Parser(
    {
      onopentag(rawName) {
        const tag = rawName.toLowerCase();
        if (tag === 'template' || tag === 'script' || tag === 'style') {
          inertDepth += 1;
          return;
        }
        if (inertDepth === 0 && BLOCK_TAGS.has(tag)) chunks.push(' ');
      },
      ontext(chunk) {
        if (inertDepth === 0) chunks.push(chunk);
      },
      onclosetag(rawName) {
        const tag = rawName.toLowerCase();
        if ((tag === 'template' || tag === 'script' || tag === 'style') && inertDepth > 0) {
          inertDepth -= 1;
          return;
        }
        if (inertDepth === 0 && BLOCK_TAGS.has(tag)) chunks.push(' ');
      },
    },
    { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
  );
  parser.write(regionHtml);
  parser.end();
  return collapse(chunks.join(''));
}

const fileName = (path: string): string => path.slice(1).split('/').map(decodeURIComponent).join('/').normalize('NFC');
const pageFiles = (path: string): string[] => {
  const base = fileName(path.endsWith('/') ? path.slice(0, -1) : path);
  return base === '' ? ['index.html'] : [`${base}/index.html`, `${base}.html`];
};
const pairKey = (doc: { collection: string; id: string }): string => JSON.stringify([doc.collection, doc.id]);
const escapeHtml = (s: string): string => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
function inspectPageMetadata(html: string, canonicalUrl: string): { hasCanonical: boolean; hasJsonLd: boolean } {
  let hasCanonical = false;
  let hasJsonLd = false;
  let templateDepth = 0;
  const parser = new Parser(
    {
      onopentag(rawName, attribs) {
        const name = rawName.toLowerCase();
        if (name === 'template') {
          templateDepth += 1;
          return;
        }
        if (templateDepth > 0) return;
        if (name === 'link') {
          const relTokens = (attribs.rel ?? '').trim().toLowerCase().split(/\s+/);
          if (relTokens.includes('canonical') && attribs.href === canonicalUrl) {
            hasCanonical = true;
          }
        } else if (name === 'script') {
          if ((attribs.type ?? '').trim().toLowerCase() === 'application/ld+json') {
            hasJsonLd = true;
          }
        }
      },
      onclosetag(rawName) {
        if (rawName.toLowerCase() === 'template' && templateDepth > 0) {
          templateDepth -= 1;
        }
      },
    },
    { lowerCaseAttributeNames: true, recognizeSelfClosing: true },
  );
  parser.write(html);
  parser.end();
  return { hasCanonical, hasJsonLd };
}

/**
 * Run the full post-build verification suite over `dist/` for a documentation
 * site using its Node-loadable `ManifoldVerifyConfig`.
 */
export async function verifyDocumentSite<
  C extends string = string,
  E extends DocumentEntry = DocumentEntry,
  D extends PublishedDocument = PublishedDocument,
>(config: ManifoldVerifyConfig<C, E, D>, options: VerifyDocumentSiteOptions<C, E>): Promise<VerifyDocumentSiteResult> {
  validateVerifyConfig(config);
  const absRoot = resolve(options.root);
  const absDist = resolve(absRoot, options.distDir ?? 'dist');
  if (!existsSync(absDist)) {
    throw new VerifyConfigError(`dist directory ${absDist} is missing — run your build first`);
  }

  const entries =
    options.entries ??
    (await loadMarkdownCollections({
      root: absRoot,
      collections: config.collections,
      schema: config.schema,
      contentDir: config.contentDir,
      generateId: config.generateId,
    }));

  const catalog = config.buildCatalog(entries);
  const navigation = config.buildNavigation(catalog);
  const inventory = await walkFiles(absDist);
  const present = new Set(inventory);
  const published = publishedDocuments(catalog);
  const drafts = draftDocuments(catalog);
  const findings: Finding[] = [];

  const urlOf = (path: string): string => new URL(joinBase(catalog.base, path), catalog.origin).href;
  const unprefixed = (href: string): string | undefined => {
    if (catalog.base === '/') return href;
    if (href === catalog.base) return '/';
    return href.startsWith(`${catalog.base}/`) ? href.slice(catalog.base.length) : undefined;
  };

  // Extract rendered HTML IDs from active elements (excluding <template>) for fragment verification.
  const pageHtml = new Map<string, string>();
  const ids = new Map<string, string[]>();
  for (const entry of published) {
    const file = pageFiles(entry.path).find((candidate) => present.has(candidate));
    if (!file) continue;
    const html = await readFile(join(absDist, file), 'utf8');
    const key = pairKey(entry.document);
    pageHtml.set(key, html);
    ids.set(key, activeElementIds(html));
  }

  const references: StructuredReference[] = [
    ...navigationReferences(navigation),
    ...(config.references ? config.references(catalog, navigation) : []),
  ];

  findings.push(
    ...catalogOutputsEmitted(catalog, inventory),
    ...draftOutputsAbsent(catalog, inventory),
    ...referenceTargetsResolve(catalog, references, {
      inventory,
      renderedIds: (doc) => ids.get(pairKey(doc)),
    }),
  );

  for (const file of config.fixedSurfaces) {
    if (!present.has(file)) findings.push({ guideline: 'Surfaces', where: file, detail: 'was not emitted' });
  }

  // No machine surface (.txt/.xml) may name a draft's exact page or source URL
  // (compared at complete URL boundaries so `/guide/` does not match `/guide/custom-slug/`).
  const draftUrls = drafts.flatMap((entry) => [entry.path, entry.source?.path].filter((p): p is string => Boolean(p)).map(urlOf));
  for (const file of inventory.filter((f) => /\.(txt|xml)$/.test(f))) {
    const text = await readFile(join(absDist, file), 'utf8');
    const surfaceUrls = new Set<string>();
    for (const rawUrl of text.match(/https?:\/\/[^\s<>()"'\]]+/g) ?? []) {
      surfaceUrls.add(rawUrl);
      const trimmed = rawUrl.replace(/[.,;:]+$/, '');
      if (trimmed) surfaceUrls.add(trimmed);
    }
    for (const url of draftUrls) {
      if (surfaceUrls.has(url)) findings.push({ guideline: 'Draft exclusion', where: file, detail: `names draft URL ${url}` });
    }
  }

  const siteHref = (href: string): string => (/^\/(?!\/)/.test(href) ? joinBase(catalog.base, href) : href);
  const checkLlmsListing = config.fixedSurfaces.includes('llms.txt');
  const checkLlmsFull = config.fixedSurfaces.includes('llms-full.txt');
  const llmsIndex = present.has('llms.txt') ? await readFile(join(absDist, 'llms.txt'), 'utf8') : '';
  const llmsFull = present.has('llms-full.txt') ? await readFile(join(absDist, 'llms-full.txt'), 'utf8') : '';
  const attributeProps = config.attributeProps ?? DEFAULT_ATTRIBUTE_PROPS;

  for (const entry of published) {
    const url = urlOf(entry.path);
    const where = `${entry.document.collection}/${entry.document.id}`;
    if (checkLlmsListing && !llmsIndex.includes(`](${url})`)) {
      findings.push({ guideline: 'Surfaces', where: 'llms.txt', detail: `does not list ${url}` });
    }
    const html = pageHtml.get(pairKey(entry.document));
    if (html === undefined) continue;

    // Exact catalog-derived canonical URL and JSON-LD (parsed HTML elements, never comments).
    const { hasCanonical, hasJsonLd } = inspectPageMetadata(html, url);
    if (!hasCanonical) {
      findings.push({ guideline: 'Metadata', where, detail: `page does not state canonical ${url}` });
    }
    if (!hasJsonLd) {
      findings.push({ guideline: 'Metadata', where, detail: 'page has no JSON-LD' });
    }
    // Exactly one <article data-authored-content> region per document page (parsed HTML).
    const regions = authoredRegions(html);
    if (regions.length !== 1) {
      findings.push({
        guideline: 'Content',
        where,
        detail: `has ${regions.length} authored-content regions, expected exactly one`,
      });
      continue;
    }
    const authoredRegion = regions[0];
    if (entry.document.sourceFormat === '.mdx') {
      const regionText = activeRegionText(authoredRegion);
      const regionElements = regionElementAttributes(authoredRegion);
      for (const [name, prop, value] of mdxComponentProps(entry.document.body)) {
        if (attributeProps[name]?.includes(prop)) {
          const attrName = prop.toLowerCase();
          const expectedCollapsed = collapse(value);
          const expectedPrefixed = /^\/(?!\/)/.test(value) ? siteHref(value) : undefined;
          const matched = regionElements.some((attrs) => {
            if (!Object.prototype.hasOwnProperty.call(attrs, attrName)) return false;
            const actual = attrs[attrName];
            return actual === value || collapse(actual) === expectedCollapsed || (expectedPrefixed !== undefined && actual === expectedPrefixed);
          });
          if (!matched) {
            findings.push({ guideline: 'Content', where, detail: `<${name} ${prop}="…"> attribute is not rendered: "${value}"` });
          }
          continue;
        }
        if (!regionText.includes(collapse(value))) {
          findings.push({ guideline: 'Content', where, detail: `<${name} ${prop}="…"> text is not rendered: "${value}"` });
        }
      }
    }
  }

  // Stylesheets map for mathematics checks.
  const css = new Map<string, string>();
  for (const file of inventory.filter((f) => f.endsWith('.css'))) {
    const text = await readFile(join(absDist, file), 'utf8');
    css.set(joinBase(catalog.base, `/${file}`), text);
  }

  // Mathematics checks (strict manifest if provided, automatic structural otherwise).
  if (config.mathematics !== undefined) {
    for (const name of Object.keys(config.mathematics)) {
      if (!published.some((entry) => `${entry.document.collection}/${entry.document.id}` === name)) {
        findings.push({ guideline: 'Mathematics', where: name, detail: 'is listed in mathematics config but is not a published document' });
      }
    }
  }
  for (const entry of published) {
    const where = `${entry.document.collection}/${entry.document.id}`;
    const html = pageHtml.get(pairKey(entry.document));
    if (html === undefined) continue;
    const sourceFile = entry.source ? fileName(entry.source.path) : undefined;
    const sources: { where: string; text: string }[] = [];
    if (checkLlmsFull) sources.push({ where: 'llms-full.txt', text: llmsFull });
    if (sourceFile) sources.push({ where: sourceFile, text: present.has(sourceFile) ? await readFile(join(absDist, sourceFile), 'utf8') : '' });
    if (config.mathematics !== undefined) {
      const { formulas = [], literals = [] } = config.mathematics[where] ?? {};
      findings.push(
        ...mathFindings({
          where,
          html,
          expected: formulas.map((f) => ({ tex: f.tex, display: f.display === true })),
          literals,
          stylesheets: css,
          emitted: (href) => present.has((unprefixed(href) ?? '').replace(/^\//, '')),
          sources,
        }),
      );
    } else {
      findings.push(
        ...mathFindings({
          where,
          html,
          stylesheets: css,
          emitted: (href) => present.has((unprefixed(href) ?? '').replace(/^\//, '')),
        }),
      );
    }
  }

  // Diagram checks (strict manifest if provided, automatic structural otherwise).
  const checkedDiagramSvgs = new Set<string>();
  const builtText = (path: string): string | undefined => {
    const file = path.replace(/^\//, '');
    return present.has(file) ? readFileSync(join(absDist, file), 'utf8') : undefined;
  };
  const builtAsset = (href: string): string | undefined => {
    const path = unprefixed(href);
    if (path === undefined) return undefined;
    checkedDiagramSvgs.add(path.replace(/^\//, ''));
    return builtText(path);
  };
  if (config.diagrams !== undefined) {
    for (const name of Object.keys(config.diagrams)) {
      if (!published.some((entry) => `${entry.document.collection}/${entry.document.id}` === name)) {
        findings.push({ guideline: 'Diagrams', where: name, detail: 'is listed in diagrams config but is not a published document' });
      }
    }
  }
  for (const entry of published) {
    const where = `${entry.document.collection}/${entry.document.id}`;
    const html = pageHtml.get(pairKey(entry.document));
    if (html === undefined) continue;
    if (config.diagrams !== undefined) {
      const expected = config.diagrams[where] ?? [];
      const sourceFile = entry.source ? fileName(entry.source.path) : undefined;
      const diagramFallback = config.components.Diagram?.textFallback;
      const machine: { where: string; text: string; must: string[] }[] = [];
      if (checkLlmsFull && diagramFallback) {
        machine.push({ where: 'llms-full.txt', text: llmsFull, must: expected.map((d) => diagramFallback(d)) });
      }
      if (sourceFile) machine.push({ where: sourceFile, text: builtText(sourceFile) ?? '', must: expected.map((d) => `src="${d.src}"`) });
      const rendered = expected.map((d) => ({ ...d, src: siteHref(d.src) }));
      findings.push(...diagramFindings({ where, html, expected: rendered, asset: builtAsset, machine }));
    } else {
      findings.push(...diagramFindings({ where, html, asset: builtAsset }));
    }
  }
  // Scan every emitted SVG under dist/diagrams/ even when no page references it.
  for (const file of inventory.filter((f) => /^diagrams\/.*\.svg$/i.test(f))) {
    if (checkedDiagramSvgs.has(file)) continue;
    const text = builtText(file);
    if (text === undefined) continue;
    for (const problem of svgAssetFindings(text)) {
      findings.push({ guideline: 'Diagrams (assets)', where: file, detail: problem });
    }
  }

  // Typst figure provenance (auto-enabled when figures/figures.json + figures/lock.json exist).
  const specPath = join(absRoot, 'figures', 'figures.json');
  const lockPath = join(absRoot, 'figures', 'lock.json');
  const figuresEnabled = config.figures?.enabled ?? (existsSync(specPath) && existsSync(lockPath));
  if (figuresEnabled) {
    const projectFile = (path: string): Buffer | undefined => (existsSync(resolve(absRoot, path)) ? readFileSync(resolve(absRoot, path)) : undefined);
    const provPath = join(absRoot, 'diagrams', 'provenance.json');
    const lock = existsSync(lockPath) ? (JSON.parse(readFileSync(lockPath, 'utf8')) as FigureLock) : undefined;
    const spec = existsSync(specPath) ? (JSON.parse(readFileSync(specPath, 'utf8')) as FigureSpec) : undefined;
    const prov = existsSync(provPath) ? (JSON.parse(readFileSync(provPath, 'utf8')) as { typst?: Record<string, unknown> }) : undefined;
    let figureInputError = false;
    if (!lock) {
      findings.push({ guideline: 'Diagrams (provenance)', where: 'figures/lock.json', detail: 'is missing' });
      figureInputError = true;
    } else {
      for (const problem of lockFindings(lock)) {
        findings.push({ guideline: 'Diagrams (provenance)', where: 'figures/lock.json', detail: problem });
        figureInputError = true;
      }
    }
    if (!spec) {
      findings.push({ guideline: 'Diagrams (provenance)', where: 'figures/figures.json', detail: 'is missing' });
      figureInputError = true;
    } else {
      for (const problem of specFindings(spec)) {
        findings.push({ guideline: 'Diagrams (provenance)', where: 'figures/figures.json', detail: problem });
        figureInputError = true;
      }
    }
    if (!prov?.typst) {
      findings.push({
        guideline: 'Diagrams (provenance)',
        where: 'diagrams/provenance.json',
        detail: 'is missing or has no typst section — run manifold figures build (or pnpm run figures:build)',
      });
      figureInputError = true;
    }
    if (!figureInputError) {
      findings.push(
        ...typstProvenanceFindings({
          spec,
          lock: lock!,
          provenance: prov!.typst,
          read: projectFile,
          emitted: (path) => (present.has(path) ? readFileSync(join(absDist, path)) : undefined),
          normalizerPath: config.figures?.normalizerPath,
        }),
      );
    }
  }

  // Local image checks (strict manifest if provided, automatic structural otherwise).
  const builtBytes = (path: string): Buffer | undefined => {
    const file = path.replace(/^\//, '');
    return present.has(file) ? readFileSync(join(absDist, file)) : undefined;
  };
  const builtImage = (href: string): Buffer | undefined => {
    const path = unprefixed(href);
    return path === undefined ? undefined : builtBytes(path);
  };
  if (config.images !== undefined) {
    for (const name of Object.keys(config.images)) {
      if (!published.some((entry) => `${entry.document.collection}/${entry.document.id}` === name)) {
        findings.push({ guideline: 'Images', where: name, detail: 'is listed in images config but is not a published document' });
      }
    }
  }
  for (const entry of published) {
    const where = `${entry.document.collection}/${entry.document.id}`;
    const html = pageHtml.get(pairKey(entry.document));
    if (html === undefined) continue;
    if (config.images !== undefined) {
      const expected = config.images[where] ?? [];
      const figureFallback = config.components.Figure?.textFallback ?? ((p: { caption?: string; alt?: string }) => `${p.caption ?? ''} ${p.alt ?? ''}`.trim());
      const needles = expected.map((image) => machineNeedles(image, figureFallback));
      const sourceFile = entry.source ? fileName(entry.source.path) : undefined;
      const machine: { where: string; text: string; must: string[] }[] = [];
      if (checkLlmsFull) machine.push({ where: 'llms-full.txt', text: llmsFull, must: needles.flatMap((n) => n.llms) });
      if (sourceFile) machine.push({ where: sourceFile, text: builtText(sourceFile) ?? '', must: needles.flatMap((n) => n.source) });
      findings.push(...imageFindings({ where, html, expected, asset: builtImage, machine }));
    } else {
      findings.push(...imageFindings({ where, html, asset: builtImage }));
    }
  }

  // Optional landing-page copy assertions.
  if (config.landingCopy && config.landingCopy.length > 0 && config.fixedSurfaces.includes('index.html')) {
    const landing = present.has('index.html') ? await readFile(join(absDist, 'index.html'), 'utf8') : '';
    for (const text of config.landingCopy) {
      if (!landing.includes(text) && !landing.includes(escapeHtml(text))) {
        findings.push({ guideline: 'Landing', where: 'index.html', detail: `does not render "${text}"` });
      }
    }
  }

  return {
    findings,
    summary: {
      published: published.length,
      drafts: drafts.length,
      references: references.length,
      files: inventory.length,
    },
  };
}
