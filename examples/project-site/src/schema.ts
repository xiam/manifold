/**
 * The document frontmatter this site accepts: manifold's `documentSchema`, plus
 * one field of this site's own.
 *
 * `related` is a list of links an author keeps in data rather than in prose:
 * site-root-relative and prefix-free (`/examples/nightly-backup/`, which the
 * layout joins onto the site prefix), or relative to the document's own page
 * (`../../manual/getting-started/installing/`, written as is). Because it is
 * data, `manifold verify` (`manifold.verify.ts`) can check every entry against
 * the build (manifold's `referenceTargetsResolve`, told which page each entry
 * is on); a link written in the Markdown body is not checked by anything here.
 *
 * Shared by `src/content.config.ts` (inside Astro) and the conformance script
 * (plain Node), so both validate frontmatter with one schema.
 */
import { z } from 'astro/zod';
import { documentSchema } from '@maquinista-dev/manifold/content';

export const siteDocumentSchema = documentSchema().extend({
  related: z.array(z.string()).default([]),
});
