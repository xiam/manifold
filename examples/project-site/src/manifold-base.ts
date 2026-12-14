/**
 * Shared Astro site loader and `ManifoldDocsEntry` builder for Kestrel.
 *
 * Variant entry modules (`src/manifold.ledger.ts`, `src/manifold.harbor.ts`)
 * supply only the five presentation components from their chosen theme;
 * content, catalog, navigation, metadata and machine surfaces are identical.
 */
import { getCollection, type CollectionEntry } from 'astro:content';
import type { ManifoldDocsEntry, ManifoldDocsLayout, ManifoldLoadedSite } from '@maquinista-dev/manifold/astro';
import {
  COLLECTIONS,
  COLLECTION_TITLES,
  siteCatalog,
  siteNavigation,
  type CollectionName,
  type SiteDocument,
  type SiteEntry,
} from './catalog.ts';
import { LANDING } from './landing.ts';
import { COMPONENTS } from './lib/components.ts';
import { ORGANIZATION, SCHEMA_TYPES, SITE, siteHref } from './site.ts';

export type AnyCollectionEntry = CollectionEntry<CollectionName>;

let cached: Promise<ManifoldLoadedSite<SiteDocument, AnyCollectionEntry>> | undefined;

export function loadSite(): Promise<ManifoldLoadedSite<SiteDocument, AnyCollectionEntry>> {
  return (cached ??= (async () => {
    const raw = await Promise.all(COLLECTIONS.map(async (collection) => [collection, await getCollection(collection)] as const));
    const byCollection = Object.fromEntries(raw) as unknown as Record<CollectionName, readonly SiteEntry[]>;
    const catalog = siteCatalog(byCollection);
    const entries = new Map<string, AnyCollectionEntry>();
    for (const [collection, list] of raw) {
      for (const item of list) {
        entries.set(`${collection}/${item.id}`, item);
      }
    }
    return { catalog, navigation: siteNavigation(catalog), entries };
  })());
}

export function createKestrelEntry(layout: ManifoldDocsLayout): ManifoldDocsEntry<SiteDocument, AnyCollectionEntry> {
  return {
    site: SITE,
    organization: ORGANIZATION,
    loadSite,
    components: COMPONENTS,
    collectionTitles: COLLECTION_TITLES,
    schemaTypes: SCHEMA_TYPES,
    landing: LANDING,
    robotsPreamble: [`Kestrel documentation. A plain-text index is at ${siteHref('/llms.txt')}.`],
    relatedOf: (doc) => doc.related,
    layout,
  };
}
