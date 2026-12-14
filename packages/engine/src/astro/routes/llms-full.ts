import { base, entry, site } from 'virtual:manifold/docs-context';
import { assertEntrySiteMatches, createSurfaceHandlers } from '../helpers.js';

export const prerender = true;

export async function GET(): Promise<Response> {
  if (!entry) throw new Error('manifoldDocs: injected llmsFull route requires `entry`');
  assertEntrySiteMatches(entry.site, site, base);
  const handlers = createSurfaceHandlers({
    loadSite: entry.loadSite,
    site: entry.site,
    components: entry.components,
    collectionTitles: entry.collectionTitles,
    robotsPreamble: entry.robotsPreamble,
  });
  return handlers.llmsFull.GET();
}
