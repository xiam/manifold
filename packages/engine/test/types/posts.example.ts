// The examples in docs/reference/posts.md, type-checked. Each fenced block
// in that file is a verbatim excerpt of this one.

// --- example: schema ---
import type { ImageMetadata } from 'astro';
import { z } from 'astro/zod';
import {
  isPublishedPlaceholder,
  newestFirst,
  normalizePost,
  postSchema,
  publishedOnly,
  sourceExtension,
  sourceHref,
  type PublishedPost,
} from '@maquinista-dev/manifold/content';
import {
  draftFileEmitted,
  draftLeaks,
  feedStatesLicence,
  pageStatesLicence,
  textStatesLicence,
  type Finding,
  type Licence,
} from '@maquinista-dev/manifold/verify';

// In src/content.config.ts, Astro's schema callback supplies the image helper:
//   schema: ({ image }) => postSchema({ image })
// This stand-in has the same type, so the schema runs outside a build.
const image = () => z.custom<ImageMetadata>();
const schema = postSchema({ image });

const frontmatter = schema.parse({
  title: 'Tide tables',
  description: 'How to read a tide table.',
  pubDate: '2026-03-01',
}); // tags: [], draft: false, placeholder: false — the defaults
const blank = schema.safeParse({ title: ' ', description: 'x', pubDate: '2026-03-01' });
// blank.success === false: 'title cannot be blank'
// --- end ---

// --- example: pipeline ---
// What getCollection('posts') returns. A real CollectionEntry<'posts'> fits the same shape.
const entries = [
  { id: 'tide-tables', filePath: 'src/content/posts/tide-tables.md', body: '# Tide tables\n',
    data: { ...frontmatter, mood: 'calm' } },
  { id: 'storm-log', filePath: 'src/content/posts/storm-log.mdx', body: '# Storm log\n',
    data: { ...frontmatter, title: 'Storm log', pubDate: new Date('2026-04-12'), mood: 'wild' } },
  { id: 'next-season', filePath: 'src/content/posts/next-season.md', body: '',
    data: { ...frontmatter, title: 'Next season', pubDate: new Date('2026-05-01'), draft: true, mood: 'calm' } },
];

// Every surface runs the same pipeline: drop drafts, newest first, flatten at the edge.
const posts = newestFirst(publishedOnly(entries)).map(normalizePost);
const latest: PublishedPost = posts[0]; // storm-log; next-season is a draft
const mood: string = posts[0].mood; // 'wild' — the project's own field, still typed

const format = sourceExtension(latest); // '.mdx', from the file name
const sourceUrl = sourceHref(latest); // '/posts/storm-log.mdx', prefix-free
// The release gate: refuse a placeholder that is not also a draft.
const blocked = entries.filter(isPublishedPlaceholder).map((entry) => entry.id); // []
// --- end ---

// --- example: verify ---
const LICENCE: Licence = { name: 'CC BY 4.0', deed: 'https://creativecommons.org/licenses/by/4.0/' };
const drafts = entries.filter((entry) => entry.data.draft).map((entry) => entry.id); // ['next-season']
const footer = `<footer>Text: ${LICENCE.name}. <a rel="license" href="${LICENCE.deed}">Licence deed</a></footer>`;

const findings: Finding[] = [
  // A draft leaks by existing, whatever the file contains.
  ...draftFileEmitted('posts/next-season/index.html', drafts),
  ...draftLeaks('<a href="/posts/storm-log/">Storm log</a>', 'index.html', drafts),
  ...pageStatesLicence({ markup: footer, text: `Text: ${LICENCE.name}. Licence deed` }, 'index.html', LICENCE),
  ...textStatesLicence(`Licence: ${LICENCE.name} (${LICENCE.deed}).`, 'llms.txt', LICENCE,
    'a text surface carries the terms with it'),
  ...feedStatesLicence(`<rss><channel><copyright>${LICENCE.name} ${LICENCE.deed}</copyright></channel></rss>`,
    'rss.xml', LICENCE),
];
// One finding: posts/next-season/index.html is a built surface for a draft.
// --- end ---

export { blank, blocked, findings, format, mood, sourceUrl };
