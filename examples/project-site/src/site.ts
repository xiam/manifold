/**
 * Kestrel — the project identity this fixture publishes under.
 *
 * Kestrel is fictional: a small command-line backup scheduler, invented so the
 * site has something concrete to document. Every value here is this consumer's.
 * manifold types the subset each subpath reads (`PublishingSite` in surfaces,
 * `DocumentSiteIdentity` and `OrganizationIdentity` in metadata), and this one
 * object satisfies all of them structurally.
 *
 * A project site names an organization, not a person: nothing here has an
 * `author`, and document metadata is built with `buildDocumentDiscovery`, which
 * never emits a `Person`.
 */
import type { ManifoldRoutesConfig } from '@maquinista-dev/manifold/astro';
import { joinBase, normalizeBase } from '@maquinista-dev/manifold/content';
import type { DocumentSchemaType, OrganizationIdentity } from '@maquinista-dev/manifold/metadata';
import type { PublishingSite } from '@maquinista-dev/manifold/surfaces';

/** The single origin. `astro.config.mjs` imports it, so `site` cannot drift. */
export const SITE_ORIGIN = 'https://kestrel.example';

/**
 * The site prefix: the path the host serves the site under. `PROJECT_SITE_BASE`
 * selects it at build time (for example `/kestrel`); unset, it is `/`, the
 * domain root. `astro.config.mjs` imports it too, so Astro's `base` and
 * `SITE.base` cannot drift.
 */
export const SITE_BASE = normalizeBase(process.env.PROJECT_SITE_BASE);

export const SITE: PublishingSite = {
  site: SITE_ORIGIN,
  base: SITE_BASE,
  title: 'Kestrel',
  description: 'Kestrel schedules local backups from one small configuration file.',
  lang: 'en',
  contentLicense: {
    name: 'CC BY 4.0',
    url: 'https://creativecommons.org/licenses/by/4.0/',
    summary: [
      'Share and adapt this documentation for any purpose.',
      'Credit the Kestrel project and link the licence.',
    ],
  },
};

export const ORGANIZATION: OrganizationIdentity = {
  name: 'The Kestrel Project',
  // The project's home is this site's home: the origin plus the prefix.
  url: new URL(joinBase(SITE_BASE, '/'), SITE_ORIGIN).href,
};

/** Examples are pages about a setup; guides and manual chapters are technical articles. */
export const SCHEMA_TYPES: Readonly<Record<string, DocumentSchemaType>> = {
  guides: 'TechArticle',
  manual: 'TechArticle',
  examples: 'WebPage',
};

/** Standard documentation routes opted into via `@maquinista-dev/manifold/astro`. */
export const MANIFOLD_ROUTES: ManifoldRoutesConfig = {
  landing: true,
  documents: true,
  sources: true,
  llms: true,
  llmsFull: true,
  robots: true,
};

/**
 * The href a template writes for a link. Paths in this site's data are
 * prefix-free (`/guides/quick-start/`), so a site-root path is joined onto the
 * prefix; a page-relative href (`../other/`, `#steps`) and an absolute URL are
 * written as they are.
 */
export const siteHref = (href: string): string => (href.startsWith('/') ? joinBase(SITE_BASE, href) : href);
