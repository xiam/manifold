import { getCollection } from 'astro:content';
import { newestFirst, normalizePost, publishedOnly } from '@maquinista-dev/manifold/content';
import { renderLlmsFull } from '@maquinista-dev/manifold/surfaces';
import { SITE } from '../consts';
import { COMPONENT_FALLBACKS } from '../lib/component-fallbacks';

// The full-content machine surface. It flattens each note to plain text, so it
// carries the registry to turn this project's `<Callout>` into a labelled line
// rather than dropping it silently.
export async function GET() {
  const posts = newestFirst(publishedOnly(await getCollection('posts'))).map(normalizePost);
  return renderLlmsFull({ posts, site: SITE, registry: COMPONENT_FALLBACKS });
}
