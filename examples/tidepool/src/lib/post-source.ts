/**
 * A note's Markdown source, read off disk.
 *
 * The one thing the engine deliberately does not do. Which format a note is and
 * where its source is served are the engine's `content` contract
 * (`sourceExtension` / `sourceHref`); the response that claims a media type is
 * its `surfaces` contract (`renderSource`). Reading the file is I/O, and the
 * engine is I/O-free, so the read lives here. Verbatim means read from disk, not
 * reconstructed from frontmatter — the point of the raw endpoint is that the
 * bytes are the author's.
 */

import { readFile } from 'node:fs/promises';
import type { CollectionEntry } from 'astro:content';
import { sourceExtension, sourceHref, type SourceExtension } from '@maquinista-dev/manifold/content';

type Post = CollectionEntry<'posts'>;

// Re-exported so importers keep one import site for source concerns; the
// definitions are the engine's.
export { sourceExtension, sourceHref };
export type { SourceExtension };

/** The file as written, frontmatter and all. */
export async function readSource(post: Post): Promise<string> {
  const path = post.filePath;
  if (path == null) {
    throw new Error(`posts/${post.id}: has no filePath, so its source cannot be published verbatim.`);
  }
  return readFile(path, 'utf8');
}
