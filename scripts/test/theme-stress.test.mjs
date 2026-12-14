/**
 * Offline static theme-layout stress checks.
 *
 * Exercises both packaged themes (`ledger` and `harbor`) against synthetic
 * non-Kestrel documentation shapes that previously broke real consumer sites:
 *   - 1, 2, 4, and 6 landing features (testing adaptive column layouts),
 *   - both a narrow 2-column table and an 8-column comparison table containing
 *     long unbreakable `<code>` paths and mixed-case `<code>` inside `<th>`,
 *   - a 22-page grouped navigation tree,
 *   - long install commands and wide code blocks,
 *   - a landing title opening with `site.title — ` (deduplicated on `<title>`
 *     and `og:title`),
 *   - an authored GFM footnote (`[^1]`) verifying fragment parity inside
 *     `<article data-authored-content>`.
 *
 * Runs strictly offline against the packed tarball without any browser
 * dependency, without touching `examples/tidepool`, and without adding a
 * workspace package.
 */

import assert from 'node:assert/strict';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'htmlparser2';
import { isAllowedThemeScript } from '@maquinista-dev/manifold/themes';
import { compareVariantBuilds, readBuild } from '../lib/compare-builds.mjs';
import { makeWorkRoot, packManifold, runPackedConsumer } from '../lib/packed-consumer.mjs';
import { cssUrls } from '../lib/site-prefix.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ORIGIN = 'https://beacon.example';
const LICENSE_URL = 'https://creativecommons.org/licenses/by/4.0/';

const STRICT_WORKSPACE = [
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

function collectElements(node, predicate, out = []) {
  if (!node) return out;
  if ((node.type === 'tag' || node.type === 'script' || node.type === 'style') && predicate(node)) out.push(node);
  for (const child of node.children ?? []) collectElements(child, predicate, out);
  return out;
}

function elementText(node) {
  if (!node) return '';
  if (node.type === 'text') return node.data ?? '';
  return (node.children ?? []).map(elementText).join('');
}

function assertNoScriptsOrRemoteFetches(files, label) {
  const decoder = new TextDecoder();
  for (const [path, bytes] of files) {
    if (path.endsWith('.html')) {
      const doc = parseDocument(decoder.decode(bytes));
      let copyScriptCount = 0;
      for (const script of collectElements(doc, (n) => n.name === 'script')) {
        if ((script.attribs.type ?? '').trim().toLowerCase() === 'application/ld+json') {
          assert.equal(script.attribs.src, undefined, `${label} ${path}: remote <script src>`);
          continue;
        }
        assert.ok(
          isAllowedThemeScript(script.attribs, elementText(script)),
          `${label} ${path}: unexpected executable <script> (neither JSON-LD nor canonical copy-code script)`,
        );
        copyScriptCount += 1;
      }
      assert.equal(copyScriptCount, 1, `${label} ${path}: expected exactly one canonical copy-code script`);
      for (const link of collectElements(doc, (n) => n.name === 'link')) {
        const rel = (link.attribs.rel ?? '').toLowerCase();
        if (rel === 'canonical' || rel === 'alternate') continue;
        assert.ok(!/^(?:https?:)?\/\//i.test(link.attribs.href ?? ''), `${label} ${path}: remote <link href>`);
      }
      for (const img of collectElements(doc, (n) => n.name === 'img')) {
        assert.ok(!/^(?:https?:)?\/\//i.test(img.attribs.src ?? ''), `${label} ${path}: remote <img src>`);
      }
    } else if (path.endsWith('.css')) {
      for (const url of cssUrls(decoder.decode(bytes))) {
        assert.ok(!/^(?:https?:)?\/\//i.test(url.trim()), `${label} ${path}: remote CSS url "${url}"`);
      }
    }
  }
}

async function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, rel);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }
}

/**
 * Strip top-level `@media (...) { ... }` blocks so static CSS assertions can
 * confirm rules apply outside mobile-only media queries.
 */
function stripMediaBlocks(css) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const mediaIdx = css.indexOf('@media', i);
    if (mediaIdx === -1) {
      out += css.slice(i);
      break;
    }
    out += css.slice(i, mediaIdx);
    const open = css.indexOf('{', mediaIdx);
    if (open === -1) break;
    let depth = 1;
    let j = open + 1;
    while (j < css.length && depth > 0) {
      if (css[j] === '{') depth += 1;
      else if (css[j] === '}') depth -= 1;
      j += 1;
    }
    i = j;
  }
  return out;
}

export async function createStressConsumerFixture(root) {
  const enginePkg = JSON.parse(await readFile(join(REPO_ROOT, 'packages/engine/package.json'), 'utf8'));
  const peers = enginePkg.peerDependencies;

  // 22 synthetic pages across 4 groups (triggers tall desktop sidebar + mobile collapse).
  const groups = [
    {
      label: 'Getting Started',
      pages: [
        ['overview', 'Overview'],
        ['quickstart', 'Quickstart'],
        ['configuration', 'Configuration'],
        ['architecture', 'Architecture'],
      ],
    },
    {
      label: 'Guides',
      pages: [
        ['queues', 'Queues & Routing'],
        ['retries', 'Retries & Backoff'],
        ['batches', 'Batch Processing'],
        ['scheduling', 'Cron Schedules'],
        ['middleware', 'Worker Middleware'],
        ['dead-letters', 'Dead-Letter Queues'],
      ],
    },
    {
      label: 'Backends',
      pages: [
        ['matrix', 'Backend Matrix'],
        ['postgres', 'PostgreSQL Driver'],
        ['sqlite', 'SQLite Embedded'],
        ['redis', 'Redis Streams'],
        ['nats', 'NATS JetStream'],
        ['memory', 'In-Memory Test'],
        ['s3-spill', 'Object Spillover'],
      ],
    },
    {
      label: 'Operations',
      pages: [
        ['metrics', 'Metrics & Tracing'],
        ['shutdown', 'Graceful Shutdown'],
        ['upgrading', 'Upgrading to v3'],
        ['cli', 'CLI Reference'],
        ['security', 'Security Model'],
      ],
    },
  ];

  const matrixBody = [
    'Beacon Queue wraps backend storage drivers behind one typed worker loop[^1].',
    '',
    '## Quick Defaults',
    '',
    'A narrow two-column table should read cleanly without border overhang on desktop:',
    '',
    '| Flag | Default |',
    '|---|---|',
    '| `--concurrency` | `16` |',
    '| `--lease-ttl` | `30s` |',
    '| `--poll-interval` | `250ms` |',
    '',
    '## Backend & Driver Matrix',
    '',
    '| Backend | Module Path | Driver (`v3.4.0`) | Build Mode | Wrap Handle | `open()` & Raw | `Tx` / `TxContext` | `Save` / `Get` / `Delete` |',
    '|---|---|---|---|---|---|---|---|',
    '| PostgreSQL | `example.invalid/beacon/v3/driver/postgres-streaming` | `example.invalid/pgdriver/v5` (`v5.12.0`) | Pure runtime | `WrapConn(*sql.DB)` | Yes | Yes | Yes |',
    '| SQLite | `example.invalid/beacon/v3/driver/sqlite-embedded` | `example.invalid/sqlite3` (`v1.18.2`) | Requires C toolchain | `WrapConn(*sql.DB)` | Yes | Yes | Yes |',
    '| Redis Streams | `example.invalid/beacon/v3/driver/redis-cluster` | `example.invalid/rediskv/v9` (`v9.4.1`) | Pure runtime | `WrapClient(*redis.Client)` | Partial | Lua script | Yes |',
    '| NATS JetStream | `example.invalid/beacon/v3/driver/nats-jetstream` | `example.invalid/natsjs/v2` (`v2.9.0`) | Pure runtime | `WrapJetStream(js.Context)` | No | Ack batch | Yes |',
    '',
    '## Worker Example',
    '',
    '```go',
    'package main',
    '',
    '// Long line intentionally exceeds 80 characters to verify horizontal scroll containment in both themes.',
    'func registerWorkers(runner *beacon.Runner, store beacon.Store) error {',
    '  return runner.Register("emails.deliver", beacon.WithMaxRetries(5), beacon.WithTimeout(30*time.Second), handleEmailDelivery)',
    '}',
    '```',
    '',
    '[^1]: Synthetic footnote checking authored fragment link parity across designs.',
    '',
  ].join('\n');

  const files = {
    'package.json': JSON.stringify(
      {
        name: 'beacon-stress-site',
        version: '0.0.0',
        private: true,
        type: 'module',
        scripts: {
          build: 'astro build',
        },
        dependencies: {
          '@maquinista-dev/manifold': enginePkg.version,
          ...peers,
        },
      },
      null,
      2,
    ),
    'pnpm-workspace.yaml': STRICT_WORKSPACE,
    'tsconfig.json': JSON.stringify({ extends: 'astro/tsconfigs/strict' }, null, 2),
    'astro.config.mjs': `import { defineConfig } from 'astro/config';
import { manifoldDocs } from '@maquinista-dev/manifold/astro';

const variant = process.env.THEME_VARIANT ?? 'ledger';
export default defineConfig({
  site: '${ORIGIN}',
  base: '/',
  outDir: process.env.SITE_OUT_DIR ?? 'dist',
  integrations: [
    manifoldDocs({
      site: '${ORIGIN}',
      base: '/',
      entry: \`./src/manifold.\${variant}.ts\`,
      routes: { landing: true, documents: true, sources: true, llms: true, llmsFull: true, robots: true },
    }),
  ],
});
`,
    'src/content.config.ts': `import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { documentSchema } from '@maquinista-dev/manifold/content';

export const collections = {
  docs: defineCollection({
    loader: glob({ pattern: '**/*.md', base: './src/content/docs' }),
    schema: documentSchema,
  }),
};
`,
    'src/site.ts': `export const SITE = {
  site: '${ORIGIN}',
  base: '/',
  title: 'Beacon Queue',
  description: 'Synthetic stress fixture for manifold packaged themes.',
  lang: 'en',
  contentLicense: {
    name: 'CC BY 4.0',
    url: '${LICENSE_URL}',
    summary: ['Synthetic fixture under CC BY 4.0.'],
  },
} as const;

const ALL_FEATURES = [
  { title: 'Deterministic leases', body: 'Every job carries an explicit lease deadline and idempotent renewal token.' },
  { title: 'Zero codegen workers', body: 'Register plain typed handlers directly against your application structs.' },
  { title: 'Structured backpressure', body: 'Per-queue concurrency caps, jittered exponential backoff, and dead-letter sinks.' },
  { title: 'Offline static docs', body: 'Clean Markdown sources alongside llms.txt so engineers and agents stay aligned.' },
  { title: 'Pluggable drivers', body: 'Switch between PostgreSQL, SQLite, Redis Streams, and NATS with one interface.' },
  { title: 'Observable queues', body: 'Emit OpenTelemetry spans and queue depth counters with zero global state.' },
];

export function landingForCount(count: number) {
  return {
    title: 'Beacon Queue — Resilient Job Runner',
    description: SITE.description,
    eyebrow: 'Synthetic fixture · v3.4.0',
    headline: 'Background jobs that stay predictable under load.',
    lede: 'Typed workers, explicit leases, and clean static documentation across four storage backends.',
    primary: { label: 'Backend Matrix', href: '/docs/matrix/' },
    secondary: { label: 'Quickstart', href: '/docs/quickstart/' },
    install: {
      label: 'Install v3',
      command: 'go get example.invalid/beacon/queue/v3@v3.4.0',
      note: 'Works with PostgreSQL, SQLite, Redis Streams, and NATS JetStream.',
    },
    features: ALL_FEATURES.slice(0, count),
    closing: {
      heading: 'Ready to inspect the backends?',
      body: 'Compare drivers and wrap existing database handles in the',
      link: { label: 'Backend Matrix', href: '/docs/matrix/' },
    },
  };
}
`,
    'src/manifold-base.ts': `import { getCollection } from 'astro:content';
import { buildDocumentCatalog, buildNavigation, normalizeDocument } from '@maquinista-dev/manifold/content';
import type { ManifoldDocsEntry } from '@maquinista-dev/manifold/astro';
import type { ThemeComponents } from '@maquinista-dev/manifold/themes';
import { landingForCount, SITE } from './site.ts';

const NAV_SPEC = ${JSON.stringify(
      groups.map((g) => ({
        kind: 'group',
        label: g.label,
        children: g.pages.map(([slug]) => ({ kind: 'document', collection: 'docs', id: slug })),
      })),
      null,
      2,
    )};

export function createStressEntry(theme: ThemeComponents): ManifoldDocsEntry {
  const count = Number(process.env.FEATURE_COUNT ?? '4');
  return {
    site: SITE,
    landing: landingForCount(count),
    components: {},
    collectionTitles: { docs: 'Documentation' },
    schemaTypes: { docs: 'TechArticle' },
    layout: theme,
    async loadSite() {
      const rawEntries = await getCollection('docs');
      const entries = new Map();
      const documents = rawEntries.map((e) => {
        entries.set(\`docs/\${e.id}\`, e);
        return normalizeDocument('docs', { id: e.id, filePath: \`src/content/docs/\${e.id}.md\`, body: e.body ?? '', data: e.data });
      });
      const catalog = buildDocumentCatalog({
        site: SITE.site,
        base: SITE.base,
        collections: [{ collection: 'docs', documents }],
        resolvePath: (doc) => \`/docs/\${doc.id}/\`,
        resolveSource: (doc) => ({ path: \`/docs/\${doc.id}.md\`, body: doc.body }),
      });
      const navigation = buildNavigation(catalog, NAV_SPEC);
      return { catalog, navigation, entries };
    },
  };
}
`,
    'src/manifold.ledger.ts': `import Landing from '@maquinista-dev/manifold/themes/ledger/Landing.astro';
import DocumentLayout from '@maquinista-dev/manifold/themes/ledger/DocumentLayout.astro';
import Note from '@maquinista-dev/manifold/themes/ledger/Note.astro';
import Diagram from '@maquinista-dev/manifold/themes/ledger/Diagram.astro';
import Figure from '@maquinista-dev/manifold/themes/ledger/Figure.astro';
import { createStressEntry } from './manifold-base.ts';

export default createStressEntry({ Landing, DocumentLayout, Note, Diagram, Figure });
`,
    'src/manifold.harbor.ts': `import Landing from '@maquinista-dev/manifold/themes/harbor/Landing.astro';
import DocumentLayout from '@maquinista-dev/manifold/themes/harbor/DocumentLayout.astro';
import Note from '@maquinista-dev/manifold/themes/harbor/Note.astro';
import Diagram from '@maquinista-dev/manifold/themes/harbor/Diagram.astro';
import Figure from '@maquinista-dev/manifold/themes/harbor/Figure.astro';
import { createStressEntry } from './manifold-base.ts';

export default createStressEntry({ Landing, DocumentLayout, Note, Diagram, Figure });
`,
  };

  for (const group of groups) {
    for (const [slug, title] of group.pages) {
      const body =
        slug === 'matrix'
          ? matrixBody
          : `Synthetic documentation page for **${title}** under ${group.label}.\n\n## Usage\n\nConfigure \`${slug}\` in your worker manifest.\n`;
      files[`src/content/docs/${slug}.md`] = `---\ntitle: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(`Reference notes for ${title}.`)}\ndraft: false\n---\n\n${body}`;
    }
  }

  await writeFiles(root, files);
}

test('packaged ledger and harbor theme stylesheets enforce hardened layout and typography invariants', async () => {
  const [ledgerCss, harborCss] = await Promise.all([
    readFile(join(REPO_ROOT, 'packages/engine/themes/ledger/theme.css'), 'utf8'),
    readFile(join(REPO_ROOT, 'packages/engine/themes/harbor/theme.css'), 'utf8'),
  ]);

  const ledgerBase = stripMediaBlocks(ledgerCss);
  const harborBase = stripMediaBlocks(harborCss);

  // Ledger invariants
  assert.doesNotMatch(ledgerCss, /grid-auto-flow:\s*column/, 'ledger must not use column-flow grid on .lg-features');
  assert.match(ledgerCss, /\.lg-features\[data-feature-count='1'\]/, 'ledger must style single-feature landing cleanly');
  assert.match(ledgerCss, /\.lg-features\[data-feature-count='2'\]/, 'ledger must style 2-feature landing cleanly');
  assert.match(ledgerCss, /\.lg-features\[data-feature-count='4'\]/, 'ledger must style 4-feature landing cleanly');
  assert.match(ledgerBase, /table\s*\{[^}]*display:\s*block;[^}]*overflow-x:\s*auto;/s, 'ledger table scroll containment must apply outside @media');
  assert.match(ledgerCss, /th\s+code\s*\{[^}]*font-variant-caps:\s*normal;[^}]*text-transform:\s*none;/s, 'ledger th code must preserve literal casing');
  assert.match(ledgerCss, /table\s+:not\(pre\)\s*>\s*code\s*\{[^}]*overflow-wrap:\s*normal;/s, 'ledger table code must disable overflow-wrap: anywhere');
  assert.doesNotMatch(ledgerCss, /\[data-authored-content\][^}]*hyphens:\s*auto/, 'ledger prose must not enable hyphens: auto');
  assert.match(ledgerCss, /--measure:\s*40rem;/, 'ledger must preserve 40rem prose measure');
  assert.match(ledgerCss, /--measure-wide:\s*56rem;/, 'ledger must declare 56rem wide measure');
  assert.match(ledgerBase, /\.lg-page:not\(\.lg-landing\)\s*>\s*\*,\s*\.lg-page:not\(\.lg-landing\)\s*\[data-authored-content\]\s*>\s*\*\s*\{[^}]*grid-column:\s*prose;[^}]*min-width:\s*0;/s, 'ledger must place ordinary grid children on the prose track by default');
  assert.match(ledgerBase, /\.lg-page:not\(\.lg-landing\)\s*\[data-authored-content\]\s*>\s*\.mf-code-wrap[^}]*grid-column:\s*wide;/s, 'ledger must span enhanced code blocks across the wide track');
  assert.match(ledgerBase, /\.mf-code-wrap\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto;/s, 'ledger .mf-code-wrap must isolate copy button outside <pre> horizontal scroll viewport');

  // Harbor invariants
  assert.match(harborCss, /--prose:\s*680px;/, 'harbor must declare 680px prose cap');
  assert.match(harborCss, /--measure:\s*820px;/, 'harbor must widen reading column to 820px');
  assert.match(harborBase, /\.hb-head\s*\{[^}]*max-width:\s*var\(--prose\);/, 'harbor page header must cap to --prose');
  assert.match(harborBase, /\.hb-body\s+\[data-authored-content\]\s*>\s*:is\([^)]*\.katex-display[^)]*\)\s*\{[^}]*max-width:\s*var\(--prose\);/, 'harbor authored prose and display math must cap to --prose');
  assert.match(harborBase, /\.mf-code-wrap\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto;/s, 'harbor .mf-code-wrap must isolate copy button outside <pre> horizontal scroll viewport');
  assert.match(harborBase, /table\s*\{[^}]*display:\s*block;[^}]*overflow-x:\s*auto;/s, 'harbor table scroll containment must apply outside @media');
  assert.match(harborCss, /th\s+code\s*\{[^}]*text-transform:\s*none;/s, 'harbor th code must preserve literal casing');
  assert.match(harborCss, /table\s+:not\(pre\)\s*>\s*code\s*\{[^}]*overflow-wrap:\s*normal;/s, 'harbor table code must disable overflow-wrap: anywhere');
  assert.match(harborCss, /\.hb-features\[data-feature-count='1'\]/, 'harbor must style single-feature landing cleanly');
  assert.match(harborCss, /\.hb-features\[data-feature-count='2'\]/, 'harbor must style 2-feature landing cleanly');
  assert.match(harborCss, /\.hb-features\[data-feature-count='4'\]/, 'harbor must style 4-feature landing cleanly');
  assert.match(
    harborCss,
    /@media\s*\(min-width:\s*720px\)\s*\{\s*@supports\s+selector\(::details-content\)\s*\{[^}]*\.hb-nav-disclosure\s*>\s*\.hb-nav-toggle\s*\{\s*display:\s*none;\s*\}[^}]*\.hb-nav-disclosure::details-content\s*\{[^}]*content-visibility:\s*visible;[^}]*display:\s*block;/s,
    'harbor must gate BOTH summary hiding and ::details-content reveal inside @supports selector(::details-content)',
  );
  assert.match(harborCss, /@media\s*\(max-width:\s*719\.98px\)[\s\S]*\.hb-pager-next\s*\{[^}]*text-align:\s*left;/, 'harbor mobile pager next must align left');
  assert.match(harborCss, /\.hb-nav-toggle::before\s*\{[^}]*content:\s*'▸'\s*\/\s*'';/, 'harbor nav toggle closed glyph must specify empty CSS alt text');
  assert.match(harborCss, /\.hb-nav-disclosure\[open\]\s*>\s*\.hb-nav-toggle::before\s*\{[^}]*content:\s*'▾'\s*\/\s*'';/, 'harbor nav toggle open glyph must specify empty CSS alt text');
});

test('packaged ledger and harbor themes pass offline synthetic stress builds across feature counts, wide/narrow tables, and 22-page nav', async (t) => {
  const work = await makeWorkRoot('manifold-theme-stress-');
  t.after(() => rm(work, { recursive: true, force: true }));

  const artifact = await packManifold({ repoRoot: REPO_ROOT, destination: join(work, 'pack') });
  const source = join(work, 'source');
  await createStressConsumerFixture(source);

  const steps = [
    { name: 'build ledger 4-feature', command: ['pnpm', 'run', 'build'], env: { THEME_VARIANT: 'ledger', FEATURE_COUNT: '4', SITE_OUT_DIR: 'dist-ledger-4' } },
    { name: 'build harbor 4-feature', command: ['pnpm', 'run', 'build'], env: { THEME_VARIANT: 'harbor', FEATURE_COUNT: '4', SITE_OUT_DIR: 'dist-harbor-4' } },
    { name: 'build ledger 1-feature', command: ['pnpm', 'run', 'build'], env: { THEME_VARIANT: 'ledger', FEATURE_COUNT: '1', SITE_OUT_DIR: 'dist-ledger-1' } },
    { name: 'build harbor 1-feature', command: ['pnpm', 'run', 'build'], env: { THEME_VARIANT: 'harbor', FEATURE_COUNT: '1', SITE_OUT_DIR: 'dist-harbor-1' } },
    { name: 'build ledger 2-feature', command: ['pnpm', 'run', 'build'], env: { THEME_VARIANT: 'ledger', FEATURE_COUNT: '2', SITE_OUT_DIR: 'dist-ledger-2' } },
    { name: 'build harbor 2-feature', command: ['pnpm', 'run', 'build'], env: { THEME_VARIANT: 'harbor', FEATURE_COUNT: '2', SITE_OUT_DIR: 'dist-harbor-2' } },
    { name: 'build ledger 6-feature', command: ['pnpm', 'run', 'build'], env: { THEME_VARIANT: 'ledger', FEATURE_COUNT: '6', SITE_OUT_DIR: 'dist-ledger-6' } },
    { name: 'build harbor 6-feature', command: ['pnpm', 'run', 'build'], env: { THEME_VARIANT: 'harbor', FEATURE_COUNT: '6', SITE_OUT_DIR: 'dist-harbor-6' } },
  ];

  const result = await runPackedConsumer({
    source,
    artifact,
    repoRoot: REPO_ROOT,
    workRoot: work,
    name: 'stress-consumer',
    subpaths: ['astro', 'content', 'metadata', 'render', 'surfaces', 'themes', 'verify'],
    steps,
  });
  assert.equal(result.failed, undefined, `stress build failed (${result.failed?.name}):\n${result.failed?.output}`);

  const [ledger4, harbor4, ledger1, harbor1, ledger2, harbor2, ledger6, harbor6] = await Promise.all([
    readBuild(join(result.dir, 'dist-ledger-4')),
    readBuild(join(result.dir, 'dist-harbor-4')),
    readBuild(join(result.dir, 'dist-ledger-1')),
    readBuild(join(result.dir, 'dist-harbor-1')),
    readBuild(join(result.dir, 'dist-ledger-2')),
    readBuild(join(result.dir, 'dist-harbor-2')),
    readBuild(join(result.dir, 'dist-ledger-6')),
    readBuild(join(result.dir, 'dist-harbor-6')),
  ]);

  // 1. Cross-design content parity holds (ledger's #lg-index chrome jump is allowed while authored footnote #user-content-fn-1 stays checked).
  assert.deepEqual(compareVariantBuilds(ledger4, harbor4, ['ledger', 'harbor']), []);
  assertNoScriptsOrRemoteFetches(ledger4, 'ledger-4');
  assertNoScriptsOrRemoteFetches(harbor4, 'harbor-4');

  const decoder = new TextDecoder();

  // 2. Landing pages: deduplicated <title> and og:title, plus adaptive feature grouping for 1, 2, 4, 6 features across both themes.
  for (const [label, build, theme, count] of [
    ['ledger-1', ledger1, 'ledger', 1],
    ['harbor-1', harbor1, 'harbor', 1],
    ['ledger-2', ledger2, 'ledger', 2],
    ['harbor-2', harbor2, 'harbor', 2],
    ['ledger-4', ledger4, 'ledger', 4],
    ['harbor-4', harbor4, 'harbor', 4],
    ['ledger-6', ledger6, 'ledger', 6],
    ['harbor-6', harbor6, 'harbor', 6],
  ]) {
    const html = decoder.decode(build.get('index.html'));
    const doc = parseDocument(html);
    const titleEl = collectElements(doc, (n) => n.name === 'title')[0];
    assert.equal(elementText(titleEl), 'Beacon Queue — Resilient Job Runner', `${label}: landing <title> must not duplicate site.title`);
    const ogTitle = collectElements(doc, (n) => n.name === 'meta' && n.attribs.property === 'og:title')[0];
    assert.equal(ogTitle?.attribs.content, 'Beacon Queue — Resilient Job Runner', `${label}: landing og:title must match deduplicated title`);

    if (theme === 'ledger') {
      const dl = collectElements(doc, (n) => n.name === 'dl' && n.attribs.class === 'lg-features')[0];
      assert.ok(dl, `${label}: missing .lg-features`);
      assert.equal(dl.attribs['data-feature-count'], String(count));
      const groups = collectElements(dl, (n) => n.name === 'div' && n.attribs.class === 'lg-feature');
      assert.equal(groups.length, count, `${label}: expected ${count} .lg-feature wrappers`);
    } else {
      const section = collectElements(doc, (n) => n.name === 'section' && n.attribs.class === 'hb-features')[0];
      assert.ok(section, `${label}: missing .hb-features`);
      assert.equal(section.attribs['data-feature-count'], String(count));
      const cards = collectElements(section, (n) => n.name === 'article');
      assert.equal(cards.length, count, `${label}: expected ${count} feature <article> cards`);
    }
  }

  // 3. Ledger document page: unique id="lg-index", .lg-trail jump link, narrow + 8-col tables present.
  {
    const html = decoder.decode(ledger4.get('docs/matrix/index.html'));
    const doc = parseDocument(html);
    const indexNodes = collectElements(doc, (n) => n.attribs?.id === 'lg-index');
    assert.equal(indexNodes.length, 1, 'ledger: expected exactly one id="lg-index"');
    assert.equal(indexNodes[0].name, 'nav');
    const trail = collectElements(doc, (n) => n.name === 'p' && n.attribs.class === 'lg-trail')[0];
    const jump = collectElements(trail, (n) => n.name === 'a' && n.attribs.href === '#lg-index');
    assert.equal(jump.length, 1, 'ledger: expected .lg-trail jump link to #lg-index');
    const tables = collectElements(doc, (n) => n.name === 'table');
    assert.equal(tables.length, 2, 'ledger: expected both narrow and wide tables');
  }

  // 4. Harbor document page: single Documentation <nav>, closed <details> disclosure, capitalized Source footer, 22 nav links.
  {
    const html = decoder.decode(harbor4.get('docs/matrix/index.html'));
    const doc = parseDocument(html);
    const docNavs = collectElements(doc, (n) => n.name === 'nav' && n.attribs['aria-label'] === 'Documentation');
    assert.equal(docNavs.length, 1, 'harbor: expected exactly one Documentation <nav> landmark');
    const disclosures = collectElements(docNavs[0], (n) => n.name === 'details' && n.attribs.class === 'hb-nav-disclosure');
    assert.equal(disclosures.length, 1, 'harbor: expected single .hb-nav-disclosure inside .hb-side');
    assert.equal(Object.hasOwn(disclosures[0].attribs, 'open'), false, 'harbor: mobile disclosure must be closed by default in HTML');
    const summaries = collectElements(disclosures[0], (n) => n.name === 'summary' && n.attribs.class === 'hb-nav-toggle');
    assert.equal(summaries.length, 1, 'harbor: expected single .hb-nav-toggle summary');
    const navLinks = collectElements(disclosures[0], (n) => n.name === 'a');
    assert.equal(navLinks.length, 22, 'harbor: expected all 22 synthetic nav links inside sidebar');
    const foot = collectElements(doc, (n) => n.name === 'footer' && n.attribs.class === 'hb-foot')[0];
    const sourceLinks = collectElements(foot, (n) => n.name === 'a' && elementText(n) === 'Source');
    assert.equal(sourceLinks.length, 1, 'harbor: footer source link must be capitalized as "Source"');
  }
});
