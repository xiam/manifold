/**
 * Conformance configuration for `manifold verify` (`pnpm run verify`).
 *
 * Supplies this site's pure catalog, navigation, schema, component registry,
 * structured references, and strict per-page mathematics / diagram / image
 * expectations to `@maquinista-dev/manifold/tools`'s `verifyDocumentSite`.
 */
import { expectedFixedSurfaces } from '@maquinista-dev/manifold/astro';
import { publishedDocuments } from '@maquinista-dev/manifold/content';
import type {
  ExpectedDiagram,
  ExpectedImage,
  ManifoldVerifyConfig,
  PageMathExpectation,
} from '@maquinista-dev/manifold/tools';
import {
  COLLECTIONS,
  siteCatalog,
  siteNavigation,
  type CollectionName,
  type SiteDocument,
  type SiteEntry,
} from './src/catalog.ts';
import { LANDING } from './src/landing.ts';
import { COMPONENTS } from './src/lib/components.ts';
import { siteDocumentSchema } from './src/schema.ts';
import { MANIFOLD_ROUTES, siteHref } from './src/site.ts';

/**
 * The formulas each page must typeset, in document order, and the dollar signs
 * that must stay text. A page not listed must typeset none.
 */
const MATHEMATICS: Readonly<Record<string, PageMathExpectation>> = {
  'manual/reference/storage': {
    formulas: [
      { tex: 'k' },
      { tex: 's' },
      { tex: 'k \\times s' },
      { tex: 'S = k \\times s', display: true },
      { tex: '7 \\times 2 = 14' },
      { tex: 'S' },
      { tex: 's' },
      { tex: 'r' },
      { tex: '\\frac{s}{r}' },
      { tex: 'i' },
      { tex: 'S_{i} = \\frac{k_{i} \\, s_{i}}{r}' },
      { tex: 'n' },
      { tex: 'S_{\\text{total}} = \\sum_{i=1}^{n} \\frac{k_{i} \\, s_{i}}{r}', display: true },
      {
        tex: '\\begin{pmatrix} k_{1} & s_{1} \\\\ k_{2} & s_{2} \\end{pmatrix}\n=\n\\begin{pmatrix} 7 & 2 \\\\ 3 & 10 \\end{pmatrix}',
        display: true,
      },
    ],
    literals: [
      { text: 'costs about $60 at the time of writing' },
      { text: 'Two disks cost $60 and $120' },
      { code: '$KESTREL_HOME' },
      { code: 'echo "$KESTREL_HOME" && du -sh "$KESTREL_HOME/snapshots"' },
    ],
  },
  'manual/reference/commands': {
    formulas: [
      { tex: 'J' },
      { tex: 'j \\in J' },
      { tex: '\\forall j \\in J : \\; k_{j} \\geq 1', display: true },
      { tex: 'F_{d}' },
      { tex: 'F_{d} < \\sum_{j \\in J_{d}} k_{j} \\, s_{j}' },
    ],
    literals: [
      { text: 'such as $4 per month' },
      { text: 'An escaped pair stays text too: $4 and $8.' },
      { code: 'kestrel doctor --root $KESTREL_HOME' },
    ],
  },
};

/**
 * The diagrams each page must show, in document order, with the words a reader
 * and a screen reader get. A page not listed must show none.
 */
const DIAGRAMS: Readonly<Record<string, readonly ExpectedDiagram[]>> = {
  'manual/getting-started/configuring': [
    {
      src: '/diagrams/retention-window.svg',
      alt: 'Nine snapshots, of which keep = 7 keeps the seven newest',
      caption: 'Retention with keep = 7',
      description: 'Nine snapshots in time order, oldest first. The two oldest are deleted; the seven newest, including the newest, are kept.',
    },
    {
      src: '/diagrams/retention-sets.svg',
      alt: 'Euler diagram: the newest snapshot lies inside the kept snapshots, which lie inside all snapshots',
      caption: 'What keep keeps, as sets',
      description:
        'All n snapshots form the set S. The kept snapshots K are a subset of S with min(n, keep) members; the rest, n minus the size of K, are deleted. The newest snapshot N lies inside K, so N is a subset of K, which is a subset of S, for every keep of at least 1.',
    },
    {
      src: '/diagrams/backup-flow.svg',
      alt: 'How a Kestrel job runs, as a flow chart',
      caption: 'How a Kestrel job runs',
      description:
        'The schedule starts a job. The job reads the source directory and writes a new snapshot to the destination. Then it counts the snapshots there. If there are more than keep, it deletes the oldest, but never the newest.',
    },
    {
      src: '/diagrams/job-states.svg',
      alt: 'State machine of one Kestrel job run',
      caption: 'The states of one run',
      description:
        'A run starts idle. The schedule moves it to running. Writing the snapshot moves it to pruning, which deletes the oldest snapshot until no more than keep remain and then moves to done. An error while running moves it to failed, and the next run starts idle again.',
    },
  ],
  'manual/reference/storage': [
    {
      src: '/diagrams/architecture.svg',
      alt: "Kestrel's parts: the scheduler reads kestrel.toml and starts the job runner, which reads the source directory and writes snapshots to the destination, where kestrel.lock lives",
      caption: 'Where a snapshot comes from and goes to',
      description:
        'The scheduler reads kestrel.toml and starts the job runner. The job runner reads the source directory and writes each snapshot to the destination. The destination also holds the kestrel.lock file.',
    },
    {
      src: '/diagrams/snapshot-usage.svg',
      alt: 'Line chart: with keep = 7 the number of snapshots kept grows by one a day from 1 to 7, then stays at 7',
      caption: 'Snapshots kept with keep = 7, day by day',
      description:
        'With one run a day, the destination holds 1 snapshot on day 0 and one more each day until it holds 7 on day 6. From then on every run adds one snapshot and deletes the oldest, so the count stays at 7.',
    },
  ],
};

/**
 * The local images each page must show, in document order. A page not listed
 * must show none (outside its diagrams).
 */
const IMAGES: Readonly<Record<string, readonly ExpectedImage[]>> = {
  'manual/getting-started/installing': [
    {
      kind: 'markdown',
      source: './images/doctor-output.png',
      alt: 'Output of kestrel doctor: two jobs found, and both destinations are writable',
    },
    { kind: 'markdown', source: './images/rule.svg', decorative: true },
    {
      kind: 'markdown',
      source: './images/snapshot-layout.svg',
      alt: 'A destination directory that holds one directory per snapshot, oldest first, and a kestrel.lock file',
    },
    { kind: 'markdown', source: './images/rule.svg', decorative: true },
  ],
  'manual/reference/storage': [
    {
      kind: 'figure',
      source: './images/usage-chart.png',
      alt: 'Bar chart: the space needed grows by 2 GB for each snapshot kept, from 2 GB at keep = 1 to 14 GB at keep = 7',
      caption: 'Space needed for a 2 GB source, by keep',
    },
    {
      kind: 'figure',
      source: '../getting-started/images/snapshot-layout.svg',
      alt: 'A destination directory that holds one directory per snapshot, oldest first, and a kestrel.lock file',
      caption: 'One directory per snapshot, beside the lock file',
    },
  ],
};

const config: ManifoldVerifyConfig<CollectionName, SiteEntry, SiteDocument> = {
  collections: COLLECTIONS,
  schema: siteDocumentSchema,
  buildCatalog: (entries) => siteCatalog(entries),
  buildNavigation: (catalog) => siteNavigation(catalog),
  components: COMPONENTS,
  fixedSurfaces: expectedFixedSurfaces(MANIFOLD_ROUTES, { sitemap: true }),
  references: (catalog) => [
    ...publishedDocuments(catalog).flatMap((entry) =>
      entry.document.related.map((href) => ({
        source: `${entry.document.collection}/${entry.document.id} related`,
        from: entry.document,
        target: { kind: 'href' as const, href: siteHref(href) },
      })),
    ),
    ...[LANDING.primary, LANDING.secondary, LANDING.closing.link].map((link) => ({
      source: `landing "${link.label}"`,
      from: { path: '/' },
      target: { kind: 'href' as const, href: siteHref(link.href) },
    })),
  ],
  landingCopy: [
    LANDING.headline,
    LANDING.lede,
    LANDING.install.command,
    ...LANDING.features.flatMap((f) => [f.title, f.body]),
  ],
  attributeProps: { Diagram: ['src', 'alt'], Figure: ['alt'] },
  mathematics: MATHEMATICS,
  diagrams: DIAGRAMS,
  images: IMAGES,
  figures: { enabled: true },
};

export default config;
