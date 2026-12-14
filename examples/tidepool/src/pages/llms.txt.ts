import { getCollection } from 'astro:content';
import { newestFirst, normalizePost, publishedOnly } from '@maquinista-dev/manifold/content';
import { renderLlmsIndex } from '@maquinista-dev/manifold/surfaces';
import { SITE } from '../consts';

// The machine index. The route gathers posts and identity; the format, the
// coverage, the absolute URLs, and the licence line are the engine's.
export async function GET() {
  const posts = newestFirst(publishedOnly(await getCollection('posts'))).map(normalizePost);
  return renderLlmsIndex({ posts, site: SITE });
}
