import type { APIContext } from 'astro';
import { getCollection } from 'astro:content';
import { publishedOnly } from '@maquinista-dev/manifold/content';
import { renderSource } from '@maquinista-dev/manifold/surfaces';
import { readSource, sourceExtension } from '../../lib/post-source';

// The raw `.mdx` source, served verbatim. Only the extension filter differs from
// the `.md` route beside it.
export async function getStaticPaths() {
  const posts = publishedOnly(await getCollection('posts'));
  return posts
    .filter((post) => sourceExtension(post) === '.mdx')
    .map((post) => ({ params: { slug: post.id }, props: { post } }));
}

export const GET = async ({ props }: APIContext) => renderSource(await readSource(props.post));
