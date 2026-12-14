import type { APIContext } from 'astro';
import { getCollection } from 'astro:content';
import { publishedOnly } from '@maquinista-dev/manifold/content';
import { renderSource } from '@maquinista-dev/manifold/surfaces';
import { readSource, sourceExtension } from '../../lib/post-source';

// The raw `.md` source, served verbatim. Reading the file is I/O the engine does
// not do; the media type is the engine's `renderSource`. The `.md`/`.mdx` split
// across two routes is the engine's `sourceExtension` claim about the bytes.
export async function getStaticPaths() {
  const posts = publishedOnly(await getCollection('posts'));
  return posts
    .filter((post) => sourceExtension(post) === '.md')
    .map((post) => ({ params: { slug: post.id }, props: { post } }));
}

export const GET = async ({ props }: APIContext) => renderSource(await readSource(props.post));
