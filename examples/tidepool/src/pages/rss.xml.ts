/**
 * Full-content RSS.
 *
 * Route glue and one project capability, exactly as the first consumer's feed
 * is. The sanitiser policy, the component-survival assertion, URL absolutising,
 * and item assembly are the engine's `renderFeed`. What stays here:
 *
 *   1. **Rendering a note.** Astro's `render()` is a virtual module that exists
 *      only inside this build; the engine's tests run in plain Node. So the
 *      Container, the MDX server renderer, and the per-note render are this
 *      route's, handed to the engine as `renderBody`.
 *   2. **The `<aside>` allow-list addition.** This publication's one component,
 *      `Callout`, renders an `<aside>`, which the engine's base feed allow-list
 *      does not include. It arrives as the additive, engine-validated extension
 *      below — the sanctioned way a consumer widens the feed for its own
 *      renderer's element without touching engine code.
 */

import type { CollectionEntry } from 'astro:content';
import { getCollection, render } from 'astro:content';
import { newestFirst, normalizePost, publishedOnly, type PublishedPost } from '@maquinista-dev/manifold/content';
import { renderFeed } from '@maquinista-dev/manifold/surfaces';
import type { FeedSanitiserExtension } from '@maquinista-dev/manifold/render';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import mdxRenderer from '@astrojs/mdx/server.js';

import { SITE } from '../consts';
import { COMPONENT_FALLBACKS } from '../lib/component-fallbacks';

/**
 * What this publication's `Callout` needs on top of the engine's base allow-list:
 * the `<aside>` element it renders into. No attributes — the note's meaning is
 * its prose, and `class` is cosmetic in a feed reader. The engine still
 * re-validates that `aside` can neither execute nor fetch before merging it.
 */
const ASIDE_EXTENSION: FeedSanitiserExtension = {
  tags: ['aside'],
};

export async function GET() {
  // Drafts excluded here, independently; the filter and newest-first order are
  // the engine's rules, applied per surface.
  const entries = newestFirst(publishedOnly(await getCollection('posts')));

  // Normalized once for the engine, kept alongside their Astro originals because
  // `render()` needs the entry and only this route has one.
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const posts = entries.map(normalizePost);

  const container = await AstroContainer.create();
  // Without the MDX server renderer an `.mdx` note renders its components as
  // nothing at all — a silent hole rather than an error.
  container.addServerRenderer({ name: '@astrojs/mdx', renderer: mdxRenderer });

  /**
   * Render one note the way the site renders it, with no client JavaScript. The
   * entry type is named, not derived from `render`: `render` is overloaded, and
   * Astro 7's live-collections overload poisons `Parameters<typeof render>[0]`.
   */
  const renderBody = async (post: PublishedPost): Promise<string> => {
    const entry = byId.get(post.id) as CollectionEntry<'posts'>;
    const { Content } = await render(entry);
    return container.renderToString(Content);
  };

  return renderFeed({
    posts,
    site: SITE,
    registry: COMPONENT_FALLBACKS,
    sanitiserExtension: ASIDE_EXTENSION,
    renderBody,
  });
}
