import type { APIContext } from 'astro';
import { findDocument, publishedDocuments, type DocumentIdentity } from '../../content.js';
import { renderDocumentSource } from '../../surfaces.js';
import { assertCatalogRouteCollisions } from '../collisions.js';
import { assertEntrySiteMatches, catalogSourcePathToRestParam } from '../helpers.js';
import { base, entry, routes, site, staticPageRoutes } from 'virtual:manifold/docs-context';

export const prerender = true;

export async function getStaticPaths() {
  if (!entry) throw new Error('manifoldDocs: injected .mdx source route requires `entry`');
  assertEntrySiteMatches(entry.site, site, base);
  const { catalog } = await entry.loadSite();
  assertCatalogRouteCollisions({ catalog, routes, staticPageRoutes });
  return publishedDocuments(catalog)
    .filter((item) => item.source !== undefined && item.document.sourceFormat === '.mdx')
    .map((item) => ({
      params: { manifoldSource: catalogSourcePathToRestParam(item.source!.path, '.mdx') },
      props: { identity: { collection: item.document.collection, id: item.document.id } satisfies DocumentIdentity },
    }));
}

export async function GET({ props }: APIContext): Promise<Response> {
  if (!entry) throw new Error('manifoldDocs: injected .mdx source route requires `entry`');
  const { catalog } = await entry.loadSite();
  const docEntry = findDocument(catalog, (props as { identity: DocumentIdentity }).identity);
  if (!docEntry) throw new Error('manifoldDocs source route: document vanished from the catalog');
  return renderDocumentSource(docEntry);
}
