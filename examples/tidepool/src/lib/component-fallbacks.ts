/**
 * What Tidepool's components become on a surface that cannot run them.
 *
 * The **shape** is the engine's — the `ComponentRegistry` type, the
 * `data-component` marker, and the region scanner come from
 * `@maquinista-dev/manifold/render`, which consumes `textFallback` when it flattens an
 * `.mdx` post for `llms-full.txt`. What is this project's is the **contents**:
 * this publication registers one component of its own, `Callout`, where the
 * first consumer registers `Diagram` and `Figure`. The engine hard-codes no
 * component name; it reads whatever registry the consumer hands it.
 *
 * Every component a post renders must appear here, or the engine's feed renderer
 * throws during `astro build`. The field names are the contract's, not this
 * file's to rename.
 */

import type { ComponentFallback, ComponentRegistry } from '@maquinista-dev/manifold/render';

// Re-exported so downstream files have one import site for component concerns;
// the definitions are the engine's.
export { COMPONENT_MARKER, markedComponents } from '@maquinista-dev/manifold/render';
export type { ComponentFallback };

const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export const COMPONENT_FALLBACKS: ComponentRegistry = {
  /**
   * A field-note aside. It server-renders to static HTML, so it survives the
   * feed as its own markup (`htmlFallback: null`) once the RSS route adds its
   * `<aside>` element to the sanitiser allow-list. The only surface without
   * markup is `llms-full.txt`, where the note collapses to a labelled line.
   */
  Callout: {
    htmlFallback: null,
    feedElement: 'aside',
    // The note prose is reproduced in full, not summarised: `plainMarkdown`
    // replaces the whole component region on the text surface, so a fallback that
    // dropped the note would drop it from llms-full.txt while HTML and the feed
    // kept it. The engine then asserts this exact text appears in the flattened
    // output, so the note cannot silently vanish.
    textFallback: (props) => {
      const title = asText(props.title);
      const note = asText(props.note);
      const label = title ? `[note: ${title}]` : '[note]';
      return note ? `${label} ${note}` : label;
    },
  },
};
