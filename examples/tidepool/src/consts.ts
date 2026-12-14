/**
 * Tidepool Field Notes — project identity and configuration.
 *
 * This is the second consumer's answer to the first consumer's `src/consts.ts`:
 * the typed inputs object the engine reads, owned entirely by this project. The
 * engine exports no `SiteConfig` type; each subpath declares the subset it reads
 * (`SiteIdentity` in metadata, `PublishingSite` in surfaces). So a consumer
 * writes its own config type and one object satisfies all of them structurally —
 * which is the boundary working: the engine is typed against a shape, not
 * against this file.
 *
 * Independent example identity: different name, different voice, a different
 * content licence (CC BY-SA 4.0 rather than CC BY 4.0), a different code licence
 * (Apache-2.0 rather than MIT), and — unlike the first consumer — a contact and
 * a social profile, to exercise the optional `Person.email` / `Person.sameAs`
 * mapping the engine derives only when a project supplies them.
 */

import { joinBase, normalizeBase } from '@maquinista-dev/manifold/content';

/** A secondary destination in the masthead, as a prefix-free site path. */
export type NavLink = { href: string; label: string };

/**
 * The typed inputs the engine reads. Its fields are the union of what the
 * engine's `SiteIdentity` (metadata) and `PublishingSite` (surfaces) subsets
 * require, plus this project's own presentation inputs (`codeLicense`,
 * `navLinks`) the engine never reads.
 */
export type SiteConfig = {
  site: string;
  base: string;
  title: string;
  description: string;
  lang: string;
  author: string;
  contentLicense: {
    name: string;
    url: string;
    summary: string[];
  };
  codeLicense: string;
  navLinks: NavLink[];
  contact?: string;
  sameAs?: string[];
};

/**
 * The single origin string. `astro.config.mjs` imports it so the build `site`
 * and `SITE.site` are one value, never two that can drift.
 */
export const SITE_ORIGIN = 'https://tidepool.example';

/**
 * The site prefix: where under the origin the site is served. `TIDEPOOL_BASE`
 * selects it at build time (for example `/kestrel`); unset, it is `/`, the
 * domain root, and every byte the build writes is what it was before prefixes
 * existed. `astro.config.mjs` reads it from here, so Astro's `base` and
 * `SITE.base` are one value.
 */
export const SITE_BASE = normalizeBase(process.env.TIDEPOOL_BASE);

export const SITE: SiteConfig = {
  site: SITE_ORIGIN,
  base: SITE_BASE,
  title: 'Tidepool Field Notes',
  description:
    'Short notes from the rocky intertidal — what the low tide leaves behind, written up the same evening.',
  lang: 'en',
  // A person, never the bare domain. The engine refuses a domain as an author.
  author: 'R. Marsh',
  contentLicense: {
    name: 'CC BY-SA 4.0',
    url: 'https://creativecommons.org/licenses/by-sa/4.0/',
    // What this licence permits, in this publication's own words — one line
    // each. The engine emits them on both llms*.txt; this project's Footer
    // renders them on every page. The feed and page metadata carry the licence
    // name and deed only, not these lines. The engine never authors them,
    // because a second publication's terms are not the first's.
    summary: [
      'Copy and redistribute these notes in any medium or format.',
      'Adapt and build on them for any purpose, even commercially.',
      'Credit R. Marsh, link this licence, note any changes you made, and share your version under the same terms.',
    ],
  },
  codeLicense: 'Apache-2.0',
  navLinks: [{ href: '/about/', label: 'About' }],
  // Set on purpose, where the first consumer leaves both absent: this exercises
  // the engine's optional identity mapping (Person.email ← contact,
  // Person.sameAs ← sameAs) that a consumer opts into by supplying the values.
  contact: 'notes@tidepool.example',
  sameAs: ['https://example.social/@tidepool'],
};

/**
 * The href a template writes for a prefix-free site path: the path under the
 * site prefix. A shared template renders at many depths, so it never writes a
 * root-anchored `/x/` or a depth-relative `../x/`; it joins the prefix here.
 */
export const sitePath = (path: string): string => joinBase(SITE.base, path);
