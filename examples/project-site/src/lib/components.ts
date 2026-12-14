/**
 * The MDX components content may use, and what each means on a surface that
 * cannot run it (`/llms-full.txt`).
 *
 * Content writes `<Note title="…" note="…" />`,
 * `<Diagram src="…" alt="…" caption="…" description="…" />` or
 * `<Figure src={image} alt="…" caption="…" />` and imports no component: each
 * variant supplies its own `Note.astro`, `Diagram.astro` and `Figure.astro` to
 * `<Content components={{ Note, Diagram, Figure }} />`. So restyling a note, a
 * diagram or a figure never touches a content file, and this registry — not a
 * layout — is what the text surface reads. (A figure's content file does
 * import its image file; that import is the asset, not a component.)
 *
 * A diagram is an image, and an image has no text: without this entry it
 * would vanish from `/llms-full.txt`. Its fallback carries the same caption and
 * description the page shows. A figure's fallback carries
 * its caption and its alt text, both literal; `src` is an expression, which the
 * fallback never reads.
 */
import type { ComponentRegistry } from '@maquinista-dev/manifold/render';

const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export const COMPONENTS: ComponentRegistry = {
  Note: {
    htmlFallback: null,
    feedElement: 'aside',
    textFallback: (props) => {
      const title = asText(props.title);
      const note = asText(props.note);
      return `[note${title ? `: ${title}` : ''}] ${note}`.trim();
    },
  },
  Diagram: {
    htmlFallback: null,
    feedElement: 'img',
    textFallback: (props) => {
      const caption = asText(props.caption);
      const description = asText(props.description);
      return `[diagram${caption ? `: ${caption}` : ''}] ${description}`.trim();
    },
  },
  Figure: {
    htmlFallback: null,
    feedElement: 'img',
    textFallback: (props) => {
      const caption = asText(props.caption);
      const alt = asText(props.alt);
      return `[figure${caption ? `: ${caption}` : ''}] ${alt}`.trim();
    },
  },
};
