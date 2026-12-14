import { joinBase } from '@maquinista-dev/manifold/content';
import { buildDocumentDiscovery } from '@maquinista-dev/manifold/metadata';
import type { PublishingSite } from '@maquinista-dev/manifold/surfaces';
import type {
  DocumentLayoutProps,
  DocumentPage,
  Landing,
  LandingProps,
  PageHead,
} from '@maquinista-dev/manifold/themes';
import { diagramDescriptionId, figureWords, themeSiteHref } from '@maquinista-dev/manifold/themes';

// --- example: theme-landing-data ---
const site: PublishingSite = {
  site: 'https://docs.example',
  base: '/kestrel',
  title: 'Kestrel',
  description: 'A small documentation site.',
  lang: 'en',
  contentLicense: {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    summary: ['Documentation is licensed under CC BY 4.0.'],
  },
};

const landing: Landing = {
  title: 'Kestrel',
  description: site.description,
  eyebrow: 'Documentation',
  headline: 'Build small, inspectable tools',
  lede: 'Self-hosted documentation with zero runtime JavaScript.',
  primary: { label: 'Quick start', href: '/guides/quick-start/' },
  secondary: { label: 'Reference', href: '/reference/overview/' },
  install: { label: 'Install', command: 'pnpm add @maquinista-dev/manifold' },
  features: [{ title: 'Self-hosted', body: 'Fonts and styles ship locally.' }],
  closing: {
    heading: 'Next steps',
    body: 'Read the reference.',
    link: { label: 'reference', href: '/reference/overview/' },
  },
};

const requiredLandingStrings: string[] = [
  landing.install.label,
  landing.closing.heading,
  landing.closing.body,
];

const head: PageHead = {
  documentTitle: site.title,
  description: landing.description,
  discovery: buildDocumentDiscovery({
    page: {
      url: new URL(joinBase(site.base, '/'), site.site),
      title: '',
      description: landing.description,
    },
    structuredData: {
      type: 'WebPage',
      document: { title: landing.title, description: landing.description },
    },
    site,
  }),
};

const landingProps: LandingProps = { head, landing, site };
// --- end ---

// --- example: theme-prefix-helpers ---
const local = themeSiteHref('/kestrel', '/guides/quick-start/'); // '/kestrel/guides/quick-start/'
const external = themeSiteHref('/kestrel', 'https://creativecommons.org/licenses/by/4.0/');
const diagramId = diagramDescriptionId('/diagrams/flow.svg');
const validated = figureWords({ alt: 'Pipeline diagram', caption: 'Build stages' });
// --- end ---

export type _ThemeRefCheck = [
  DocumentPage,
  DocumentLayoutProps,
  typeof landingProps,
  typeof requiredLandingStrings,
  typeof local,
  typeof external,
  typeof diagramId,
  typeof validated,
];
