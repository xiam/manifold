import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { postSchema } from '@maquinista-dev/manifold/content';

/**
 * The posts collection. The loader — where this project keeps its notes — is
 * ours; the schema and its invariants (non-blank title/description, heroAlt
 * required with heroImage, draft/placeholder booleans, the md-and-mdx glob
 * reach into subdirectories) are the engine's `postSchema`, unchanged. A
 * consumer may extend the frontmatter with its own fields; it may not redeclare
 * the four the engine derives (id, filePath, sourceFormat, body).
 */
const posts = defineCollection({
  loader: glob({ base: './src/content/posts', pattern: '**/*.{md,mdx}' }),
  schema: ({ image }) => postSchema({ image }),
});

export const collections = { posts };
