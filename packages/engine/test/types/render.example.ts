// The examples in docs/reference/render.md, type-checked. Each fenced block
// in that file is a verbatim excerpt of this one.

// --- example: registry ---
import {
  COMPONENT_MARKER,
  assertComponentsSurvived,
  assertInertBaseAllowList,
  assertSameOriginFetches,
  componentRegions,
  feedSanitiserPolicy,
  markedComponents,
  plainMarkdown,
  withHtmlFallbacks,
  type ComponentRegion,
  type ComponentRegistry,
  type FeedSanitiserExtension,
} from '@maquinista-dev/manifold/render';

// A fallback reads literal string props only; anything else reads as empty.
const asText = (value: unknown): string => (typeof value === 'string' ? value : '');

const COMPONENTS: ComponentRegistry = {
  // Server-renders static HTML, so the feed carries its own render.
  Note: {
    htmlFallback: null,
    feedElement: 'aside',
    textFallback: (props) => `[note] ${asText(props.note)}`,
  },
  // Renders a <canvas> a feed cannot show, so the feed carries a picture instead.
  Chart: {
    htmlFallback: () =>
      `<figure ${COMPONENT_MARKER}="Chart"><img src="/charts/latency.png" alt="Latency by week"></figure>`,
    feedElement: 'img',
    textFallback: (props) => `[chart: ${asText(props.caption)}]`,
  },
};
// --- end ---

// --- example: regions ---
// What the project's renderBody returned for one post.
const rendered =
  '<p>Intro.</p>' +
  '<aside data-component="Note"><p>Times are local.</p>' +
  '<div data-component="Chart"><canvas></canvas></div></aside>';

const names: string[] = markedComponents(rendered); // ['Note', 'Chart']
const regions: ComponentRegion[] = componentRegions(rendered); // [{ name: 'Note', start: 13, end: 124 }, …]
const forFeed = withHtmlFallbacks(rendered, COMPONENTS);
// The Note keeps its own render. The Chart inside it becomes its <figure>.
// --- end ---

// --- example: flatten ---
const source = [
  "import data from './latency.json';",
  '',
  '# Latency',
  '',
  '<Note note="Times are local." />',
  '',
  'Read the *weekly* numbers below.',
  '',
].join('\n');
const text = plainMarkdown(source, { where: 'posts/latency.mdx', mdx: true, registry: COMPONENTS });
// '# Latency\n\n[note] Times are local.\n\nRead the *weekly* numbers below.\n'
const markdown = plainMarkdown('# Plain {not an expression}\n', { where: 'posts/plain.md', mdx: false, registry: COMPONENTS });
// A .md body is returned unchanged.
// --- end ---

// --- example: policy ---
// This publication's additions: an <aside> for its notes, inert SVG for its diagrams.
const extension: FeedSanitiserExtension = {
  tags: ['aside', 'svg', 'path'],
  attributes: { svg: ['viewBox', 'role', 'aria-label'], path: ['d', 'fill', 'stroke'] },
};
// renderFeed builds this policy for every item from the same extension. Calling it
// yourself, for example in a unit test, refuses a bad extension before any build.
const policy = feedSanitiserPolicy(extension, new URL('https://tide.example.org/posts/latency/'));
const allowedTags: string[] = policy.allowedTags; // the base tags, then 'aside', 'svg', 'path'
// --- end ---

// --- example: checks ---
// The feed item after sanitising: URLs are absolute, and both components survived.
const sanitised =
  '<p>Intro.</p>' +
  '<aside data-component="Note"><p>Times are local.</p>' +
  '<figure data-component="Chart"><img src="https://tide.example.org/charts/latency.png" alt="Latency by week" /></figure></aside>';

// renderFeed runs both checks on every item. Each throws; neither returns findings.
assertComponentsSurvived({ rendered: forFeed, sanitised, slug: 'latency', registry: COMPONENTS });
assertSameOriginFetches(sanitised, new URL('https://tide.example.org'), 'latency');

// Runs once when /render loads, over the engine's own base. Exported for tests.
assertInertBaseAllowList({ a: ['href', 'title'], img: ['src', 'alt'] });
// --- end ---

export { allowedTags, markdown, names, regions, text };
