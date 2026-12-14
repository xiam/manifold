/**
 * Dependency-free clean-room documentation-site scaffolder (`manifold init`).
 *
 * Imports ONLY Node built-ins (`node:*`) so a fresh user can unpack a verified
 * `@maquinista-dev/manifold` archive anywhere with zero ancestor `node_modules`
 * and run:
 *   node <unpacked>/package/dist/cli.js init ./my-docs --archive /path/to/archive.tgz
 *
 * Reads all dependency versions from the selected archive's own
 * `package/package.json` and `package/consumer-pins.json` bytes (or from the
 * executing package when `--archive` is omitted), containing zero hardcoded
 * dependency versions.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export type InitTheme = 'ledger' | 'harbor' | 'custom';

export type ArchiveConsumerPins = {
  readonly manifold: string;
  readonly resolver: string;
  readonly peers: Readonly<Record<string, string>>;
  readonly obligations?: readonly {
    readonly package: string;
    readonly constraint: string;
    readonly declaredBy: string;
    readonly optional: boolean;
  }[];
  readonly proven: Readonly<Record<string, string>>;
  readonly recipes: {
    readonly check: Readonly<Record<string, string>>;
    readonly math: Readonly<Record<string, string>>;
  };
};

export type ArchivePackageMetadata = {
  readonly manifest: {
    readonly name: string;
    readonly version: string;
    readonly private?: boolean;
    readonly engines?: { readonly node?: string };
    readonly peerDependencies?: Readonly<Record<string, string>>;
  };
  readonly pins: ArchiveConsumerPins;
};

export type InitSiteOptions = {
  readonly dir: string;
  readonly cwd?: string;
  readonly archive?: string;
  readonly absoluteArchive?: boolean;
  readonly theme?: InitTheme;
  readonly title?: string;
  readonly site?: string;
  readonly base?: string;
  readonly math?: boolean;
  readonly force?: boolean;
};

export type InitSiteResult = {
  readonly dir: string;
  readonly theme: InitTheme;
  readonly site: string;
  readonly base: string;
  readonly math: boolean;
  readonly manifoldLocator: string;
  readonly manifoldVersion: string;
  readonly files: readonly string[];
};

const MANIFOLD_NAME = '@maquinista-dev/manifold';
const RESOLVER_PATTERN = /^pnpm@(\d+\.\d+\.\d+)$/;
const EXACT_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const VALID_THEMES = new Set<InitTheme>(['ledger', 'harbor', 'custom']);

const STRICT_PNPM_WORKSPACE = [
  'strictPeerDependencies: true',
  'autoInstallPeers: false',
  'resolvePeersFromWorkspaceRoot: false',
  'engineStrict: true',
  'enablePrePostScripts: true',
  'nodeLinker: isolated',
  'hoist: false',
  'strictDepBuilds: true',
  'allowBuilds: {}',
  '',
].join('\n');

/**
 * Validate a bare http(s) site origin without importing `astro/zod`.
 * Matches `normalizePublicationPath('/', site)` from `@maquinista-dev/manifold/content`.
 */
export function validateSiteOrigin(raw: string): string {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error(`--site ${JSON.stringify(raw)} is not an absolute http(s) origin`);
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`--site ${JSON.stringify(raw)} is not an absolute URL`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`--site ${JSON.stringify(raw)} is not an http(s) origin`);
  }
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    const hint =
      url.pathname !== '/'
        ? ` State a deployment path prefix in --base (here ${JSON.stringify(url.pathname)}) and keep --site a bare origin.`
        : '';
    throw new Error(`--site ${JSON.stringify(raw)} is not a bare origin.${hint}`);
  }
  return url.origin;
}

/**
 * Validate and normalize a site base prefix without importing `astro/zod`.
 * Matches `normalizeBase` from `@maquinista-dev/manifold/content`, refusing
 * percent-escaped prefixes such as `/café` or `/a%24b`.
 */
export function validateBasePrefix(raw: string | undefined): string {
  if (raw === undefined || raw === '') return '/';
  if (typeof raw !== 'string') throw new Error(`--base ${JSON.stringify(raw)} is not a string`);
  const shown = JSON.stringify(raw);
  if (!raw.startsWith('/')) throw new Error(`--base ${shown} does not start with "/"`);
  if (raw.startsWith('//')) throw new Error(`--base ${shown} is protocol-relative and would leave the site`);
  const trimmed = raw.replace(/\/+$/, '');
  if (trimmed === '') return '/';
  if (trimmed.includes('?') || trimmed.includes('#')) {
    throw new Error(`--base ${shown} carries a query or fragment`);
  }
  if (/[\s\p{Cc}\\]/u.test(trimmed)) {
    throw new Error(`--base ${shown} contains whitespace, a control character, or a backslash`);
  }
  const segments = trimmed.slice(1).split('/');
  const decoded: string[] = [];
  for (const segment of segments) {
    if (segment === '') throw new Error(`--base ${shown} has an empty segment`);
    let text: string;
    try {
      text = decodeURIComponent(segment);
    } catch {
      throw new Error(`--base ${shown} has a malformed percent-escape`);
    }
    if (text === '.' || text === '..') throw new Error(`--base ${shown} has a dot segment`);
    if (/[/\\?#\s\p{Cc}]/u.test(text)) {
      throw new Error(`--base ${shown} percent-encodes a separator, query, fragment, whitespace, or control character`);
    }
    decoded.push(text);
  }
  let canonical: string;
  try {
    canonical = `/${decoded.map(encodeURIComponent).join('/')}`;
  } catch {
    throw new Error(`--base ${shown} is not well-formed Unicode`);
  }
  const resolved = new URL(canonical, 'https://prefix.invalid/');
  if (resolved.origin !== 'https://prefix.invalid' || resolved.pathname !== canonical) {
    throw new Error(`--base ${shown} does not resolve to itself`);
  }
  if (canonical.includes('%')) {
    throw new Error(
      `--base ${shown} canonicalizes to ${JSON.stringify(canonical)}, which contains a percent-escape; ` +
        'use plain ASCII path segments without percent-escapes',
    );
  }
  return canonical;
}

function assertExactPinMap(
  value: unknown,
  label: string,
  requiredKeys: readonly string[] = [],
): Readonly<Record<string, string>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object mapping package names to exact versions`);
  }
  const out: Record<string, string> = {};
  for (const [name, version] of Object.entries(value as Record<string, unknown>)) {
    if (typeof version !== 'string' || !EXACT_VERSION_PATTERN.test(version)) {
      throw new Error(`${label}.${name} must be an exact version string, got ${JSON.stringify(version)}`);
    }
    out[name] = version;
  }
  for (const key of requiredKeys) {
    if (!(key in out)) {
      throw new Error(`${label} is missing required pin "${key}"`);
    }
  }
  return out;
}

function mapsEqual(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i]!;
    if (key !== keysB[i] || a[key] !== b[key]) return false;
  }
  return true;
}

/**
 * Validate that a manifold package's `package.json` and `consumer-pins.json`
 * agree on identity, version, exact peers, resolver, Node floor, and recipes.
 */
export function validateArchivePackageMetadata(
  manifestRaw: unknown,
  pinsRaw: unknown,
  sourceLabel: string,
): ArchivePackageMetadata {
  if (!manifestRaw || typeof manifestRaw !== 'object' || Array.isArray(manifestRaw)) {
    throw new Error(`${sourceLabel}: package.json is not a JSON object`);
  }
  if (!pinsRaw || typeof pinsRaw !== 'object' || Array.isArray(pinsRaw)) {
    throw new Error(`${sourceLabel}: consumer-pins.json is not a JSON object`);
  }
  const manifest = manifestRaw as Record<string, unknown>;
  const pins = pinsRaw as Record<string, unknown>;

  if (manifest.name !== MANIFOLD_NAME) {
    throw new Error(`${sourceLabel}: package name is ${JSON.stringify(manifest.name)}, expected ${JSON.stringify(MANIFOLD_NAME)}`);
  }
  if (typeof manifest.version !== 'string' || !EXACT_VERSION_PATTERN.test(manifest.version)) {
    throw new Error(`${sourceLabel}: invalid package version ${JSON.stringify(manifest.version)}`);
  }
  const engines = manifest.engines as { node?: unknown } | undefined;
  if (typeof engines?.node !== 'string' || engines.node.trim() === '') {
    throw new Error(`${sourceLabel}: package.json is missing engines.node`);
  }
  if (pins.manifold !== manifest.version) {
    throw new Error(
      `${sourceLabel}: consumer-pins.json manifold version (${JSON.stringify(pins.manifold)}) disagrees with package.json version (${JSON.stringify(manifest.version)})`,
    );
  }
  if (typeof pins.resolver !== 'string' || !RESOLVER_PATTERN.test(pins.resolver)) {
    throw new Error(`${sourceLabel}: consumer-pins.json resolver must be an exact "pnpm@x.y.z", got ${JSON.stringify(pins.resolver)}`);
  }

  const manifestPeers = assertExactPinMap(manifest.peerDependencies, `${sourceLabel} package.json peerDependencies`);
  const pinPeers = assertExactPinMap(pins.peers, `${sourceLabel} consumer-pins.json peers`);
  if (!mapsEqual(manifestPeers, pinPeers)) {
    throw new Error(`${sourceLabel}: consumer-pins.json peers disagree with package.json peerDependencies`);
  }
  const proven = assertExactPinMap(pins.proven, `${sourceLabel} consumer-pins.json proven`, [
    '@astrojs/markdown-remark',
    '@astrojs/mdx',
    '@astrojs/sitemap',
  ]);
  const recipesRaw = pins.recipes as { check?: unknown; math?: unknown } | undefined;
  const check = assertExactPinMap(recipesRaw?.check, `${sourceLabel} consumer-pins.json recipes.check`, [
    '@astrojs/check',
    'typescript',
  ]);
  const math = assertExactPinMap(recipesRaw?.math, `${sourceLabel} consumer-pins.json recipes.math`, [
    'katex',
    'rehype-katex',
  ]);

  return {
    manifest: {
      name: manifest.name,
      version: manifest.version,
      private: manifest.private === true,
      engines: { node: engines.node },
      peerDependencies: manifestPeers,
    },
    pins: {
      manifold: pins.manifold,
      resolver: pins.resolver,
      peers: pinPeers,
      obligations: Array.isArray(pins.obligations)
        ? (pins.obligations as ArchiveConsumerPins['obligations'])
        : [],
      proven,
      recipes: { check, math },
    },
  };
}

function readTarMemberUtf8(archivePath: string, member: string): string {
  try {
    return execFileSync('tar', ['-xOzf', archivePath, member], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const stderr = (error as { stderr?: string | Buffer })?.stderr?.toString().trim();
    throw new Error(`cannot read ${member} from archive ${archivePath}${stderr ? `: ${stderr}` : ''}`);
  }
}

/** Read and validate `package/package.json` and `package/consumer-pins.json` from a `.tgz` archive. */
export function readArchivePackageMetadata(archivePath: string): ArchivePackageMetadata {
  if (!existsSync(archivePath)) {
    throw new Error(`archive does not exist: ${archivePath}`);
  }
  const stat = lstatSync(archivePath);
  if (!stat.isFile()) {
    throw new Error(`archive path is not a regular file: ${archivePath}`);
  }
  let manifestRaw: unknown;
  let pinsRaw: unknown;
  try {
    manifestRaw = JSON.parse(readTarMemberUtf8(archivePath, 'package/package.json'));
  } catch (error) {
    throw new Error(`invalid package/package.json in ${archivePath}: ${(error as Error).message}`);
  }
  try {
    pinsRaw = JSON.parse(readTarMemberUtf8(archivePath, 'package/consumer-pins.json'));
  } catch (error) {
    throw new Error(`invalid package/consumer-pins.json in ${archivePath}: ${(error as Error).message}`);
  }
  return validateArchivePackageMetadata(manifestRaw, pinsRaw, archivePath);
}

/** Read and validate metadata from the currently executing `@maquinista-dev/manifold` package. */
export function readExecutingPackageMetadata(): ArchivePackageMetadata {
  const pkgRoot = fileURLToPath(new URL('../..', import.meta.url));
  const manifestPath = join(pkgRoot, 'package.json');
  const pinsPath = join(pkgRoot, 'consumer-pins.json');
  const manifestRaw = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const pinsRaw = JSON.parse(readFileSync(pinsPath, 'utf8'));
  return validateArchivePackageMetadata(manifestRaw, pinsRaw, pkgRoot);
}

/**
 * Canonicalize a possibly non-existent target path by applying `realpathSync`
 * to its nearest existing ancestor so relative `file:` paths never skew across
 * OS temp-directory symlinks (e.g. `/var` -> `/private/var`).
 */
function canonicalPathForTarget(targetAbs: string): string {
  const missing: string[] = [];
  let cursor = resolve(targetAbs);
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) break;
    missing.unshift(basename(cursor));
    cursor = parent;
  }
  const realBase = existsSync(cursor) ? realpathSync(cursor) : cursor;
  return missing.length > 0 ? join(realBase, ...missing) : realBase;
}

/** Compute the `file:` locator written into `<targetDir>/package.json` for a verified archive. */
export function computeArchiveLocator(
  targetDir: string,
  archivePath: string,
  options: { readonly absolute?: boolean } = {},
): { readonly archiveRealPath: string; readonly locator: string } {
  const archiveRealPath = realpathSync(archivePath);
  const toPosix = (p: string) => p.split(sep).join('/');
  if (options.absolute) {
    return { archiveRealPath, locator: `file:${toPosix(archiveRealPath)}` };
  }
  const targetReal = canonicalPathForTarget(targetDir);
  let rel = toPosix(relative(targetReal, archiveRealPath));
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return { archiveRealPath, locator: `file:${rel}` };
}

function slugifyPackageName(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'manifold-docs-site';
}

/**
 * Escape user-supplied inline prose for MDX so punctuation such as `{...}`,
 * `<...>`, `$...$`, `*`, `_`, backticks, brackets, `&`, `|`, `~`, and `\`
 * renders as literal text under both Astro's MDX compiler and `@mdx-js/mdx`.
 */
function escapeMdxInlineText(text: string): string {
  return text.replace(/[\\{}<>$*_`[\]~&|]/g, '\\$&');
}

function sortedRecord(entries: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(entries).sort()) {
    out[key] = entries[key]!;
  }
  return out;
}

function buildStarterFiles(params: {
  readonly packageName: string;
  readonly title: string;
  readonly site: string;
  readonly base: string;
  readonly theme: InitTheme;
  readonly math: boolean;
  readonly locator: string;
  readonly metadata: ArchivePackageMetadata;
}): Record<string, string> {
  const { packageName, title, site, base, theme, math, locator, metadata } = params;
  const { manifest, pins } = metadata;

  const dependencies = sortedRecord({
    [MANIFOLD_NAME]: locator,
    ...pins.peers,
    ...pins.proven,
    ...(math ? pins.recipes.math : {}),
  });
  const devDependencies = sortedRecord({
    ...pins.recipes.check,
  });

  const pkgJson = `${JSON.stringify(
    {
      name: packageName,
      version: '0.0.0',
      private: true,
      type: 'module',
      engines: { node: manifest.engines!.node },
      packageManager: pins.resolver,
      scripts: {
        dev: 'astro dev',
        build: 'astro build',
        check: 'astro check --tsconfig tsconfig.json',
        verify: 'manifold verify',
      },
      dependencies,
      devDependencies,
    },
    null,
    2,
  )}\n`;

  const astroConfigImports = [
    "import { defineConfig } from 'astro/config';",
    "import mdx from '@astrojs/mdx';",
    "import sitemap from '@astrojs/sitemap';",
    ...(math
      ? [
          "import { unified } from '@astrojs/markdown-remark';",
          "import remarkMath from 'remark-math';",
          "import rehypeKatex from 'rehype-katex';",
        ]
      : []),
    "import { manifoldDocs } from '@maquinista-dev/manifold/astro';",
  ];

  const astroConfig = `${astroConfigImports.join('\n')}

export default defineConfig({
  integrations: [
    mdx(),
    sitemap(),
    manifoldDocs({
      site: ${JSON.stringify(site)},
      base: ${JSON.stringify(base)},
      entry: './src/manifold.ts',
      routes: true,
      sitemap: true,${
        math
          ? `
      math: { unified, remarkMath, rehypeKatex },
      documentStylesheets: ['katex/dist/katex.min.css'],`
          : ''
      }
    }),
  ],
});
`;

  const themeImports =
    theme === 'custom'
      ? [
          "import Landing from './layouts/Landing.astro';",
          "import DocumentLayout from './layouts/DocumentLayout.astro';",
          "import Note from './components/Note.astro';",
        ]
      : [
          `import Landing from '@maquinista-dev/manifold/themes/${theme}/Landing.astro';`,
          `import DocumentLayout from '@maquinista-dev/manifold/themes/${theme}/DocumentLayout.astro';`,
          `import Note from '@maquinista-dev/manifold/themes/${theme}/Note.astro';`,
        ];

  const files: Record<string, string> = {
    'package.json': pkgJson,
    'pnpm-workspace.yaml': STRICT_PNPM_WORKSPACE,
    'tsconfig.json': `${JSON.stringify(
      {
        extends: 'astro/tsconfigs/strict',
        include: ['.astro/types.d.ts', 'src/**/*', 'manifold.verify.ts'],
      },
      null,
      2,
    )}\n`,
    'astro.config.mjs': astroConfig,
    'src/site.ts': `import type { ManifoldRoutesConfig } from '@maquinista-dev/manifold/astro';
import type { DocumentSchemaType } from '@maquinista-dev/manifold/metadata';
import type { PublishingSite } from '@maquinista-dev/manifold/surfaces';

export const SITE: PublishingSite = {
  site: ${JSON.stringify(site)},
  base: ${JSON.stringify(base)},
  title: ${JSON.stringify(title)},
  description: ${JSON.stringify(`${title} documentation site built with @maquinista-dev/manifold.`)},
  lang: 'en',
  contentLicense: {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    summary: ['Documentation is licensed under CC BY 4.0.'],
  },
};

export const COLLECTION_TITLES = {
  guides: 'Guides',
  manual: 'Manual',
} as const;

export const SCHEMA_TYPES: Readonly<Record<string, DocumentSchemaType>> = {
  guides: 'TechArticle',
  manual: 'TechArticle',
};

export const MANIFOLD_ROUTES: ManifoldRoutesConfig = {
  landing: true,
  documents: true,
  sources: true,
  llms: true,
  llmsFull: true,
  robots: true,
};
`,
    'src/schema.ts': `import { documentSchema } from '@maquinista-dev/manifold/content';

export const docsSchema = documentSchema();
`,
    'src/content.config.ts': `import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { docsSchema } from './schema.ts';

export const collections = {
  guides: defineCollection({
    loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/guides' }),
    schema: docsSchema,
  }),
  manual: defineCollection({
    loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/manual' }),
    schema: docsSchema,
  }),
};
`,
    'src/catalog.ts': `import {
  buildDocumentCatalog,
  normalizeDocument,
  type DocumentCatalog,
  type DocumentEntry,
  type PublishedDocument,
} from '@maquinista-dev/manifold/content';
import { SITE } from './site.ts';

export type SiteEntries = {
  readonly guides: readonly DocumentEntry[];
  readonly manual: readonly DocumentEntry[];
};

export function buildSiteCatalog(entries: SiteEntries): DocumentCatalog<PublishedDocument> {
  return buildDocumentCatalog({
    site: SITE.site,
    base: SITE.base,
    collections: [
      {
        collection: 'guides',
        documents: entries.guides
          .map((entry) => normalizeDocument('guides', entry))
          .sort((a, b) => a.id.localeCompare(b.id)),
      },
      {
        collection: 'manual',
        documents: entries.manual
          .map((entry) => normalizeDocument('manual', entry))
          .sort((a, b) => a.id.localeCompare(b.id)),
      },
    ],
    resolvePath: (doc) => \`/\${doc.collection}/\${doc.id}/\`,
    resolveSource: (doc) => ({
      path: \`/\${doc.collection}/\${doc.id}\${doc.sourceFormat}\`,
      body: doc.body,
    }),
  });
}
`,
    'src/navigation.ts': `import {
  buildNavigation,
  type DocumentCatalog,
  type Navigation,
  type PublishedDocument,
} from '@maquinista-dev/manifold/content';

export function buildSiteNavigation(catalog: DocumentCatalog<PublishedDocument>): Navigation<PublishedDocument> {
  return buildNavigation(catalog, [
    {
      kind: 'group',
      label: 'Guides',
      children: [{ kind: 'document', collection: 'guides', id: 'getting-started' }],
    },
    {
      kind: 'group',
      label: 'Manual',
      children: [{ kind: 'document', collection: 'manual', id: 'overview' }],
    },
  ]);
}
`,
    'src/landing.ts': `import type { Landing } from '@maquinista-dev/manifold/themes';
import { SITE } from './site.ts';

export const LANDING: Landing = {
  title: SITE.title,
  description: SITE.description,
  eyebrow: 'Documentation',
  headline: SITE.title,
  lede: 'Content-first static documentation with machine-readable surfaces and automated verification.',
  primary: { label: 'Getting started', href: '/guides/getting-started/' },
  secondary: { label: 'Read the manual', href: '/manual/overview/' },
  install: {
    label: 'Verify locally',
    command: 'pnpm run check && pnpm run build && pnpm run verify',
    note: 'Checks types, builds static output, and verifies catalog references and surfaces.',
  },
  features: [
    {
      title: 'Content-first authoring',
      body: 'Write guides and manual chapters in Markdown or MDX under src/content/.',
    },
    {
      title: 'Verified output',
      body: 'manifold verify checks emitted files, canonical links, references, and draft exclusion.',
    },
  ],
  closing: {
    heading: 'Start reading',
    body: 'Open the getting-started guide or inspect the manual overview.',
    link: { label: 'Getting started', href: '/guides/getting-started/' },
  },
};
`,
    'src/lib/components.ts': `import type { ComponentRegistry } from '@maquinista-dev/manifold/render';

export const COMPONENTS: ComponentRegistry = {
  Note: {
    textFallback: ({ title, note }) => [title, note].filter(Boolean).join(': '),
    htmlFallback: null,
    feedElement: 'aside',
  },
};
`,
    'src/manifold.ts': `import { getCollection, type CollectionEntry } from 'astro:content';
import type { ManifoldDocsEntry } from '@maquinista-dev/manifold/astro';
import type { PublishedDocument } from '@maquinista-dev/manifold/content';
${themeImports.join('\n')}
import { buildSiteCatalog } from './catalog.ts';
import { LANDING } from './landing.ts';
import { COMPONENTS } from './lib/components.ts';
import { buildSiteNavigation } from './navigation.ts';
import { COLLECTION_TITLES, SCHEMA_TYPES, SITE } from './site.ts';

type AnyEntry = CollectionEntry<'guides'> | CollectionEntry<'manual'>;

let cached:
  | Promise<{
      catalog: ReturnType<typeof buildSiteCatalog>;
      navigation: ReturnType<typeof buildSiteNavigation>;
      entries: Map<string, AnyEntry>;
    }>
  | undefined;

export function loadSite() {
  return (cached ??= (async () => {
    const [guides, manual] = await Promise.all([getCollection('guides'), getCollection('manual')]);
    const catalog = buildSiteCatalog({ guides, manual });
    const entries = new Map<string, AnyEntry>();
    for (const item of [...guides, ...manual]) {
      entries.set(\`\${item.collection}/\${item.id}\`, item);
    }
    return { catalog, navigation: buildSiteNavigation(catalog), entries };
  })());
}

const entry: ManifoldDocsEntry<PublishedDocument, AnyEntry> = {
  site: SITE,
  loadSite,
  components: COMPONENTS,
  collectionTitles: COLLECTION_TITLES,
  schemaTypes: SCHEMA_TYPES,
  landing: LANDING,
  layout: {
    Landing,
    DocumentLayout,
    mdxComponents: { Note },
  },
};

export default entry;
`,
    'manifold.verify.ts': `import { expectedFixedSurfaces } from '@maquinista-dev/manifold/astro';
import { themeSiteHref } from '@maquinista-dev/manifold/themes';
import type { ManifoldVerifyConfig } from '@maquinista-dev/manifold/tools';
import { buildSiteCatalog } from './src/catalog.ts';
import { LANDING } from './src/landing.ts';
import { COMPONENTS } from './src/lib/components.ts';
import { buildSiteNavigation } from './src/navigation.ts';
import { docsSchema } from './src/schema.ts';
import { MANIFOLD_ROUTES, SITE } from './src/site.ts';

const config: ManifoldVerifyConfig<'guides' | 'manual'> = {
  collections: ['guides', 'manual'] as const,
  schema: docsSchema,
  buildCatalog: (entries) => buildSiteCatalog(entries),
  buildNavigation: (catalog) => buildSiteNavigation(catalog),
  components: COMPONENTS,
  fixedSurfaces: expectedFixedSurfaces(MANIFOLD_ROUTES, { sitemap: true }),
  landingCopy: [LANDING.headline],
  references: () => [
    { source: 'landing:primary', target: { kind: 'href', href: themeSiteHref(SITE.base, LANDING.primary.href, SITE.site) }, from: { path: '/' } },
    { source: 'landing:secondary', target: { kind: 'href', href: themeSiteHref(SITE.base, LANDING.secondary.href, SITE.site) }, from: { path: '/' } },
    { source: 'landing:closing', target: { kind: 'href', href: themeSiteHref(SITE.base, LANDING.closing.link.href, SITE.site) }, from: { path: '/' } },
  ],
};

export default config;
`,
    'src/content/guides/getting-started.mdx': `---
title: "Getting Started"
description: ${JSON.stringify(`Start writing documentation with ${title}.`)}
---

## Overview

Welcome to ${escapeMdxInlineText(title)}. Edit the Markdown and MDX files under \`src/content/\` and run \`pnpm run verify\` after building.

<Note title="Tip" note="Edit src/content/ to add guides and manual chapters." />
${
  math
    ? `
## Mathematics

Inline expressions such as $E = mc^2$ and display equations compile at build time with KaTeX:

$$
\\int_0^1 x^2 \\, dx = \\frac{1}{3}
$$
`
    : ''
}
`,
    'src/content/manual/overview.md': `---
title: "Manual Overview"
description: ${JSON.stringify(`Reference structure and publishing workflow for ${title}.`)}
---

## Structure

Published documents live in typed content collections declared in \`src/content.config.ts\` and verified by \`manifold.verify.ts\`.

## Verification

Run \`pnpm run check && pnpm run build && pnpm run verify\` to confirm types, HTML output, machine surfaces (\`llms.txt\`, \`llms-full.txt\`, \`robots.txt\`), and draft exclusion.
`,
    'src/content/guides/draft-notes.md': `---
title: Unpublished Draft Notes
description: Example draft excluded from builds and machine surfaces.
draft: true
---

## Draft Only

DRAFT_SENTINEL_UNPUBLISHED — this draft must never appear in emitted output.
`,
  };

  if (theme === 'custom') {
    files['src/layouts/Landing.astro'] = `---
import Head from '@maquinista-dev/manifold/themes/Head.astro';
import { themeSiteHref, type LandingProps } from '@maquinista-dev/manifold/themes';

type Props = LandingProps;
const { head, landing, site } = Astro.props;
const href = (target: string) => themeSiteHref(site.base, target, site.site);
---
<!doctype html>
<html lang={site.lang}>
  <head>
    <Head head={head} />
  </head>
  <body>
    <main>
      {landing.eyebrow && <p>{landing.eyebrow}</p>}
      <h1>{landing.headline}</h1>
      <p>{landing.lede}</p>
      <p>
        <a href={href(landing.primary.href)}>{landing.primary.label}</a>
        {' · '}
        <a href={href(landing.secondary.href)}>{landing.secondary.label}</a>
      </p>
      <section>
        <h2>{landing.install.label}</h2>
        <pre><code>{landing.install.command}</code></pre>
        {landing.install.note && <p>{landing.install.note}</p>}
      </section>
      <section>
        {landing.features.map((feature) => (
          <div>
            <h2>{feature.title}</h2>
            <p>{feature.body}</p>
          </div>
        ))}
      </section>
      <section>
        <h2>{landing.closing.heading}</h2>
        <p>{landing.closing.body}</p>
        <p><a href={href(landing.closing.link.href)}>{landing.closing.link.label}</a></p>
      </section>
    </main>
    <footer>
      <p>
        Licensed under <a href={site.contentLicense.url} rel="license">{site.contentLicense.name}</a>.
      </p>
    </footer>
  </body>
</html>
`;

    files['src/layouts/DocumentLayout.astro'] = `---
import Head from '@maquinista-dev/manifold/themes/Head.astro';
import { themeSiteHref, type DocumentLayoutProps } from '@maquinista-dev/manifold/themes';

type Props = DocumentLayoutProps;
const { page } = Astro.props;
const href = (target: string) => themeSiteHref(page.site.base, target, page.site.site);
---
<!doctype html>
<html lang={page.site.lang}>
  <head>
    <Head head={page.head} />
  </head>
  <body>
    <header>
      <a href={href('/')}>{page.site.title}</a>
    </header>
    <main>
      <h1>{page.title}</h1>
      <p>{page.description}</p>
      <article data-authored-content>
        <slot />
      </article>
      {page.sourceHref && (
        <p><a href={href(page.sourceHref)}>View source</a></p>
      )}
    </main>
    <footer>
      <p>
        Licensed under <a href={page.site.contentLicense.url} rel="license">{page.site.contentLicense.name}</a>.
      </p>
    </footer>
  </body>
</html>
`;

    files['src/components/Note.astro'] = `---
import type { NoteProps } from '@maquinista-dev/manifold/themes';

type Props = NoteProps;
const { title, note } = Astro.props;
---
<aside data-component="Note">
  <p>{title && <strong>{title}</strong>} {note}</p>
</aside>
`;
  }

  return files;
}

/**
 * Scaffold a ready-to-install manifold documentation site.
 * Validates all inputs and archive metadata before creating or writing any file.
 */
export async function initSite(options: InitSiteOptions): Promise<InitSiteResult> {
  if (!options || typeof options.dir !== 'string' || options.dir.trim() === '') {
    throw new Error('manifold init requires a target directory path');
  }
  const cwd = options.cwd ? resolve(options.cwd) : process.cwd();
  const targetDir = resolve(cwd, options.dir);
  const theme: InitTheme = options.theme ?? 'ledger';
  if (!VALID_THEMES.has(theme)) {
    throw new Error(`unsupported --theme ${JSON.stringify(theme)} (expected ledger, harbor, or custom)`);
  }
  const site = validateSiteOrigin(options.site ?? 'https://docs.example');
  const base = validateBasePrefix(options.base);
  const title = (options.title ?? 'Documentation').trim();
  if (title === '') {
    throw new Error('--title must be a non-empty string');
  }
  if (/[\r\n]/.test(title)) {
    throw new Error('--title must be a single line');
  }
  const math = options.math === true;

  // Validate target directory before inspecting or writing anything.
  if (existsSync(targetDir)) {
    const stat = lstatSync(targetDir);
    if (!stat.isDirectory()) {
      throw new Error(`target path exists and is not a directory: ${targetDir}`);
    }
    const existing = readdirSync(targetDir);
    if (existing.length > 0 && !options.force) {
      throw new Error(`target directory is not empty: ${targetDir} (pass --force to overwrite)`);
    }
  }

  // Read and validate package/pins metadata from the selected archive (or executing package).
  let metadata: ArchivePackageMetadata;
  let locator: string;
  if (options.archive !== undefined) {
    if (typeof options.archive !== 'string' || options.archive.trim() === '') {
      throw new Error('--archive must name a path to a verified @maquinista-dev/manifold .tgz archive');
    }
    const archiveAbs = resolve(cwd, options.archive);
    metadata = readArchivePackageMetadata(archiveAbs);
    locator = computeArchiveLocator(targetDir, archiveAbs, { absolute: options.absoluteArchive }).locator;
  } else {
    metadata = readExecutingPackageMetadata();
    if (metadata.manifest.private === true) {
      throw new Error(
        `manifold init requires --archive <path.tgz>: ${MANIFOLD_NAME}@${metadata.manifest.version} is distributed as a verified tarball archive (private: true) and cannot be installed from the public npm registry`,
      );
    }
    locator = metadata.manifest.version;
  }

  const files = buildStarterFiles({
    packageName: slugifyPackageName(basename(targetDir)),
    title,
    site,
    base,
    theme,
    math,
    locator,
    metadata,
  });

  const written: string[] = [];
  await mkdir(targetDir, { recursive: true });
  for (const rel of Object.keys(files).sort()) {
    const abs = join(targetDir, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, files[rel]!, 'utf8');
    written.push(rel);
  }

  return {
    dir: targetDir,
    theme,
    site,
    base,
    math,
    manifoldLocator: locator,
    manifoldVersion: metadata.manifest.version,
    files: written,
  };
}
