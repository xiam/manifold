import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { siteDocumentSchema } from './schema.ts';

/**
 * One collection per directory under `src/content/`. Where the files live is
 * this site's choice; the frontmatter schema is manifold's `documentSchema`
 * plus `related` (`src/schema.ts`).
 */
const documents = (base: string) =>
  defineCollection({
    loader: glob({ base: `./src/content/${base}`, pattern: '**/*.{md,mdx}' }),
    schema: siteDocumentSchema,
  });

export const collections = {
  guides: documents('guides'),
  manual: documents('manual'),
  examples: documents('examples'),
};
