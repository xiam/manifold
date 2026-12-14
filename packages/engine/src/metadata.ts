/**
 * The **metadata** division of the reusable publishing engine.
 *
 * Prepares the discovery record a page's `<head>` needs — the canonical URL,
 * Open Graph fields, the `twitter:card`, and the JSON-LD — while the project's
 * templates decide how to emit it. See "Metadata and discovery" in
 * `docs/SPECS.md`.
 *
 * The engine builds the *data*; it never writes markup. The only coupling is to
 * the `PublishedPost` model (for a post's `BlogPosting`), the `PublishedDocument`
 * model (for an undated document's `WebPage`/`TechArticle`), and a structural
 * subset of the site identity — never a project template.
 */

import { joinBase, type PublishedDocument, type PublishedPost } from './content.js';

/**
 * The site-identity fields the discovery and JSON-LD builders read.
 *
 * The two optional fields are the *sole* source of their profile properties:
 * the engine takes no second identity carrier that could disagree with
 * this one, so there is no precedence for an implementer to guess. Absent means
 * the property is omitted — never defaulted, never placeholdered.
 */
export type SiteIdentity = {
  /** Absolute origin URL — with `base`, the Person's `url` in profile JSON-LD. */
  site: string;
  /**
   * The site prefix, the same value as Astro's `base`. Optional; absent means
   * the domain root. Canonicalised by `normalizeBase` from the `…/content`
   * subpath. The Person's `url` is the site's home, `site` plus this prefix.
   */
  base?: string;
  /** Site name — `og:site_name` and the title suffix. */
  title: string;
  /** BCP-47 language — `inLanguage`. */
  lang: string;
  /** Attributed author — `Person.name` in JSON-LD. */
  author: string;
  /** Contact address — the sole source of `Person.email`. Absent is valid. */
  contact?: string;
  /** Same-person profile links — the sole source of `Person.sameAs`. Absent is valid. */
  sameAs?: string[];
};

/** The page's own identity the layout supplies. */
export type PageIdentity = { url: URL; title: string; description: string };

/**
 * The project declares which structured data a page wants; the engine never
 * infers it from a URL. `profile` carries no payload — the engine derives the
 * `Person` from `site` (the single identity source). Only `post` carries a
 * payload, because a post is per-page data the site identity does not hold.
 */
/**
 * The post fields a `BlogPosting` needs — the frontmatter subset of the
 * normalized model, so a layout supplies what it already has without fabricating
 * a whole `PublishedPost`.
 */
export type PostStructuredData = Pick<PublishedPost, 'title' | 'description' | 'pubDate' | 'tags'> & {
  updatedDate?: Date;
};

export type StructuredDataRequest =
  | { kind: 'post'; post: PostStructuredData }
  | { kind: 'profile' }
  | { kind: 'none' };

export type DiscoveryData = {
  canonical: URL;
  openGraph: { type: 'article' | 'website'; siteName: string; title: string; description: string; url: URL };
  twitterCard: 'summary';
  /** Present iff the request is `post` or `profile`; omitted for `none` (the index). */
  jsonLd?: unknown;
};

/**
 * `<title>` and `og:title`: the page title with the site name appended, or the
 * site name alone for the home page (an empty/absent title).
 */
export const composePageTitle = (title: string | undefined, siteTitle: string): string =>
  title ? `${title} — ${siteTitle}` : siteTitle;

/**
 * `JSON.stringify` that also escapes `<`, so a value containing `</script>`
 * cannot close the JSON-LD block early and spill markup into the document. The
 * result is equivalent JSON.
 */
export const serializeJsonLd = (jsonLd: unknown): string => JSON.stringify(jsonLd).replace(/</g, '\\u003c');

const postJsonLd = (post: PostStructuredData, canonical: URL, site: SiteIdentity) => ({
  '@context': 'https://schema.org',
  '@type': 'BlogPosting',
  headline: post.title,
  description: post.description,
  datePublished: post.pubDate.toISOString(),
  ...(post.updatedDate ? { dateModified: post.updatedDate.toISOString() } : {}),
  ...(post.tags.length > 0 ? { keywords: post.tags.join(', ') } : {}),
  url: canonical.href,
  mainEntityOfPage: { '@type': 'WebPage', '@id': canonical.href },
  inLanguage: site.lang,
  author: { '@type': 'Person', name: site.author },
  publisher: { '@type': 'Person', name: site.author },
});

const profileJsonLd = (canonical: URL, site: SiteIdentity) => ({
  '@context': 'https://schema.org',
  '@type': 'ProfilePage',
  url: canonical.href,
  inLanguage: site.lang,
  mainEntity: {
    '@type': 'Person',
    name: site.author,
    // The site's home — its origin plus its prefix — derived from the single
    // identity source. At the root prefix this is the origin, as it always was.
    url: new URL(joinBase(site.base, '/'), site.site).href,
    /*
     * The two optional claims, emitted only when the project actually makes
     * them. A blank `contact` and an empty `sameAs` are treated as not supplied
     * rather than published: `"email": ""` and `"sameAs": []` are assertions in
     * the structured data — an address nobody reads, a claim about accounts
     * naming none — where the omitted property asserts nothing at all. Missing
     * beats wrong, so the engine narrows to silence instead of defaulting.
     */
    ...(site.contact?.trim() ? { email: site.contact } : {}),
    ...(site.sameAs && site.sameAs.length > 0 ? { sameAs: site.sameAs } : {}),
  },
});

/**
 * Build the discovery record for a page. The layout supplies the page identity
 * and the structured-data request; the engine returns the canonical URL, the
 * Open Graph fields (`type` is `article` for a post, `website` otherwise), the
 * `twitter:card`, and — for a `post` or `profile` — the JSON-LD object. `none`
 * omits `jsonLd` entirely (the index emits no structured data).
 */
export function buildDiscovery(input: {
  page: PageIdentity;
  structuredData: StructuredDataRequest;
  site: SiteIdentity;
}): DiscoveryData {
  const { page, structuredData, site } = input;
  const isPost = structuredData.kind === 'post';
  const jsonLd =
    structuredData.kind === 'post'
      ? postJsonLd(structuredData.post, page.url, site)
      : structuredData.kind === 'profile'
        ? profileJsonLd(page.url, site)
        : undefined;
  return {
    canonical: page.url,
    openGraph: {
      type: isPost ? 'article' : 'website',
      siteName: site.title,
      title: composePageTitle(page.title, site.title),
      description: page.description,
      url: page.url,
    },
    twitterCard: 'summary',
    ...(jsonLd !== undefined ? { jsonLd } : {}),
  };
}

// ---------------------------------------------------------------------------
// Undated documents
//
// Everything above is unchanged: `buildDiscovery` and `StructuredDataRequest`
// keep their exact types and bytes. What follows is a second builder for the
// document model of "Documents and the publication catalog" — a guide, a manual
// chapter, an example — which has no publication date and is not written by a
// person the site identity names. See "Document discovery and machine surfaces"
// in `docs/SPECS.md`, and `docs/reference/document-surfaces.md`.
//
// A separate builder, not a fourth variant of `StructuredDataRequest`: widening
// that union would break a consumer that switches over it exhaustively, which is
// a contract change a conforming consumer must adapt to. A new export is not.
// ---------------------------------------------------------------------------

/**
 * The schema.org type a document page declares. There is deliberately no
 * default: whether a page is a technical article or just a web page is the
 * consumer's claim to make, so it is chosen explicitly on every call.
 */
export type DocumentSchemaType = 'WebPage' | 'TechArticle';

/**
 * An organization that stands behind a project site — the optional `author` and
 * `publisher` of its documents. It is the **only** identity a document's JSON-LD
 * ever names: the engine never derives a `Person` from `SiteIdentity.author` for
 * a document. Absent optional fields, a blank string, and an empty `sameAs` are
 * omitted, never defaulted — missing beats wrong.
 */
export type OrganizationIdentity = {
  /** The organization's name. Required and non-blank. */
  name: string;
  /** Its home page: an absolute `http(s)` URL. */
  url?: string;
  /** A logo image: an absolute `http(s)` URL. */
  logo?: string;
  /** Same-organization profile links: absolute `http(s)` URLs. */
  sameAs?: readonly string[];
};

/**
 * The document fields the JSON-LD needs — the subset of `PublishedDocument`, so
 * a layout passes `entry.document` from the catalog as it is. There is no date
 * field to fill in but `updatedDate`, which the author declared.
 */
export type DocumentStructuredData = Pick<PublishedDocument, 'title' | 'description' | 'updatedDate'>;

/** What a document page asks for. `type` is required; `organization` is optional. */
export type DocumentStructuredDataRequest = {
  type: DocumentSchemaType;
  document: DocumentStructuredData;
  organization?: OrganizationIdentity;
};

/**
 * The site-identity fields the document builder reads. `author`, `contact` and
 * `sameAs` are deliberately not among them: they describe a person, and a
 * project site's documents must build without one.
 */
export type DocumentSiteIdentity = Pick<SiteIdentity, 'title' | 'lang'>;

const isBlankText = (value: unknown): boolean => typeof value !== 'string' || value.trim() === '';

/** An absolute http(s) URL, or the error that names the field which is not one. */
function absoluteHttpUrl(value: string, field: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${field} ${JSON.stringify(value)} is not an absolute URL`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${field} ${JSON.stringify(value)} is not an http(s) URL`);
  }
  return url.href;
}

const organizationJsonLd = (organization: OrganizationIdentity) => {
  if (isBlankText(organization.name)) throw new Error('organization.name cannot be blank');
  const sameAs = (organization.sameAs ?? []).map((link, i) => absoluteHttpUrl(link, `organization.sameAs[${i}]`));
  return {
    '@type': 'Organization',
    name: organization.name,
    ...(organization.url?.trim() ? { url: absoluteHttpUrl(organization.url, 'organization.url') } : {}),
    ...(organization.logo?.trim() ? { logo: absoluteHttpUrl(organization.logo, 'organization.logo') } : {}),
    ...(sameAs.length > 0 ? { sameAs } : {}),
  };
};

const documentJsonLd = (request: DocumentStructuredDataRequest, canonical: URL, site: DocumentSiteIdentity) => {
  const { type, document, organization } = request;
  if (type !== 'WebPage' && type !== 'TechArticle') {
    throw new Error(`document structured-data type ${JSON.stringify(type)} is neither "WebPage" nor "TechArticle"`);
  }
  if (isBlankText(document.title)) throw new Error('document title cannot be blank');
  if (isBlankText(document.description)) throw new Error('document description cannot be blank');
  const updated = document.updatedDate;
  if (updated !== undefined && !(updated instanceof Date && !Number.isNaN(updated.valueOf()))) {
    throw new Error('document updatedDate, when present, must be a valid Date');
  }
  const org = organization === undefined ? undefined : organizationJsonLd(organization);
  const article = type === 'TechArticle';
  return {
    '@context': 'https://schema.org',
    '@type': type,
    // `headline` is an Article property; a WebPage is named.
    ...(article ? { headline: document.title } : { name: document.title }),
    description: document.description,
    // The one date a document may carry is the one its author declared. There is
    // never a `datePublished`: an undated document has no publication date, and
    // the engine does not invent one.
    ...(updated ? { dateModified: updated.toISOString() } : {}),
    url: canonical.href,
    ...(article ? { mainEntityOfPage: { '@type': 'WebPage', '@id': canonical.href } } : {}),
    inLanguage: site.lang,
    ...(org ? { author: org, publisher: org } : {}),
  };
};

/**
 * Build the discovery record for an undated document page.
 *
 * The same record `buildDiscovery` returns — canonical URL (`page.url`, which the
 * consumer resolves from the catalog path), Open Graph, `twitter:card` — with
 * JSON-LD of the explicitly chosen `type`. `og:type` is `article` for a
 * `TechArticle` and `website` for a `WebPage`.
 *
 * Never emitted for a document: `Person`, `BlogPosting`, `ProfilePage`, or
 * `datePublished`. `author` and `publisher` appear only when an `organization`
 * is supplied, and are that organization.
 *
 * Throws on a `type` that is not one of the two, a blank title or description,
 * an invalid `updatedDate`, a blank organization name, or an organization
 * `url`, `logo` or `sameAs` entry that is not an absolute `http(s)` URL.
 */
export function buildDocumentDiscovery(input: {
  page: PageIdentity;
  structuredData: DocumentStructuredDataRequest;
  site: DocumentSiteIdentity;
}): DiscoveryData {
  const { page, structuredData, site } = input;
  const jsonLd = documentJsonLd(structuredData, page.url, site);
  return {
    canonical: page.url,
    openGraph: {
      type: structuredData.type === 'TechArticle' ? 'article' : 'website',
      siteName: site.title,
      title: composePageTitle(page.title, site.title),
      description: page.description,
      url: page.url,
    },
    twitterCard: 'summary',
    jsonLd,
  };
}
