import { test } from 'node:test';
import assert from 'node:assert/strict';

// Byte-for-byte control cases for the legacy post surfaces and discovery builder.
// The expected strings were captured from the pre-document baseline for fixed
// inputs and are held here verbatim. Adding document APIs is an additive change
// only while every one of these stays identical: a consumer with posts and no
// catalog must not see one byte move.
import { buildDiscovery, serializeJsonLd } from '@maquinista-dev/manifold/metadata';
import { renderFeed, renderLlmsFull, renderLlmsIndex } from '@maquinista-dev/manifold/surfaces';

const SITE = {
  site: 'https://example.test',
  title: 'Example',
  description: 'A   second   consumer.',
  lang: 'en-GB',
  contentLicense: {
    name: 'CC0 1.0',
    url: 'https://creativecommons.org/publicdomain/zero/1.0/',
    summary: ['No rights reserved.', 'Do as you like.'],
  },
};
const REGISTRY = {
  Sparkline: { htmlFallback: null, feedElement: 'svg', textFallback: (p) => `[sparkline: ${p.caption}]` },
};
const POSTS = [
  {
    id: 'second', filePath: 'content/second.mdx', sourceFormat: '.mdx',
    body: 'import S from "../s";\n\n## Before\n\n<Sparkline caption="rising" />\n\nAfter.\n',
    title: 'A [bracketed] title', description: 'About\nsecond.',
    pubDate: new Date('2026-03-05T00:00:00.000Z'), updatedDate: new Date('2026-03-06T00:00:00.000Z'),
    tags: ['a', 'b'], draft: false, placeholder: false,
  },
  {
    id: 'first', filePath: 'content/first.md', sourceFormat: '.md', body: 'Body of first.\n',
    title: 'first', description: 'About first.', pubDate: new Date('2026-03-04T00:00:00.000Z'),
    tags: [], draft: false, placeholder: false,
  },
];
const IDENTITY = {
  site: 'https://example.test', title: 'Example', lang: 'en-GB', author: 'A. Writer',
  contact: 'a@example.test', sameAs: ['https://social.example/@a'],
};
const page = (path) => ({ url: new URL(path, 'https://example.test'), title: 'T', description: 'D' });

test('renderLlmsIndex output is byte-identical to the pre-document baseline', async () => {
  assert.equal(await renderLlmsIndex({ posts: POSTS, site: SITE }).text(), "# Example\n\n> A second consumer.\n\nEvery post's Markdown source is published at its own path with `.md` or `.mdx`\nin place of the trailing slash. https://example.test/llms-full.txt is every\npost in full, in one file.\n\nContent is licensed CC0 1.0 — https://creativecommons.org/publicdomain/zero/1.0/\nNo rights reserved.\nDo as you like.\n\n## Posts\n\n- [A \\[bracketed\\] title](https://example.test/posts/second/): About second.\n- [first](https://example.test/posts/first/): About first.\n");
});

test('renderLlmsFull output is byte-identical to the pre-document baseline', async () => {
  assert.equal(await renderLlmsFull({ posts: POSTS, site: SITE, registry: REGISTRY }).text(), "# Example\n\n> A second consumer.\n\nEvery published post in full, newest first. The index is at https://example.test/llms.txt.\n\nContent is licensed CC0 1.0 — https://creativecommons.org/publicdomain/zero/1.0/\nNo rights reserved.\nDo as you like.\n\n---\n\n# A [bracketed] title\n\nPublished: 2026-03-05\nUpdated: 2026-03-06\nURL: https://example.test/posts/second/\n\n## Before\n\n[sparkline: rising]\n\nAfter.\n\n---\n\n# first\n\nPublished: 2026-03-04\nURL: https://example.test/posts/first/\n\nBody of first.\n");
});

test('renderFeed output is byte-identical to the pre-document baseline', async () => {
  const response = await renderFeed({
    posts: [POSTS[1]].map((p) => ({ ...p, body: 'x', tags: ['t'] })),
    site: SITE,
    registry: {},
    renderBody: () => '<p>Hi <a href="/posts/x/">x</a></p>',
  });
  assert.equal(await response.text(), "<?xml version=\"1.0\" encoding=\"UTF-8\"?><rss version=\"2.0\" xmlns:content=\"http://purl.org/rss/1.0/modules/content/\"><channel><title>Example</title><description>A   second   consumer.</description><link>https://example.test/</link><language>en-GB</language><copyright>Content licensed CC0 1.0 — https://creativecommons.org/publicdomain/zero/1.0/</copyright><item><title>first</title><link>https://example.test/posts/first/</link><guid isPermaLink=\"true\">https://example.test/posts/first/</guid><description>About first.</description><pubDate>Wed, 04 Mar 2026 00:00:00 GMT</pubDate><content:encoded>&lt;p&gt;Hi &lt;a href=&quot;https://example.test/posts/x/&quot;&gt;x&lt;/a&gt;&lt;/p&gt;</content:encoded><category>t</category></item></channel></rss>");
});

test('buildDiscovery post, profile and none records are byte-identical to the pre-document baseline', () => {
  const record = (path, structuredData) => serializeJsonLd(buildDiscovery({ page: page(path), structuredData, site: IDENTITY }));
  assert.equal(record('/posts/second/', { kind: 'post', post: POSTS[0] }), "{\"canonical\":\"https://example.test/posts/second/\",\"openGraph\":{\"type\":\"article\",\"siteName\":\"Example\",\"title\":\"T — Example\",\"description\":\"D\",\"url\":\"https://example.test/posts/second/\"},\"twitterCard\":\"summary\",\"jsonLd\":{\"@context\":\"https://schema.org\",\"@type\":\"BlogPosting\",\"headline\":\"A [bracketed] title\",\"description\":\"About\\nsecond.\",\"datePublished\":\"2026-03-05T00:00:00.000Z\",\"dateModified\":\"2026-03-06T00:00:00.000Z\",\"keywords\":\"a, b\",\"url\":\"https://example.test/posts/second/\",\"mainEntityOfPage\":{\"@type\":\"WebPage\",\"@id\":\"https://example.test/posts/second/\"},\"inLanguage\":\"en-GB\",\"author\":{\"@type\":\"Person\",\"name\":\"A. Writer\"},\"publisher\":{\"@type\":\"Person\",\"name\":\"A. Writer\"}}}");
  assert.equal(record('/about/', { kind: 'profile' }), "{\"canonical\":\"https://example.test/about/\",\"openGraph\":{\"type\":\"website\",\"siteName\":\"Example\",\"title\":\"T — Example\",\"description\":\"D\",\"url\":\"https://example.test/about/\"},\"twitterCard\":\"summary\",\"jsonLd\":{\"@context\":\"https://schema.org\",\"@type\":\"ProfilePage\",\"url\":\"https://example.test/about/\",\"inLanguage\":\"en-GB\",\"mainEntity\":{\"@type\":\"Person\",\"name\":\"A. Writer\",\"url\":\"https://example.test/\",\"email\":\"a@example.test\",\"sameAs\":[\"https://social.example/@a\"]}}}");
  assert.equal(record('/', { kind: 'none' }), "{\"canonical\":\"https://example.test/\",\"openGraph\":{\"type\":\"website\",\"siteName\":\"Example\",\"title\":\"T — Example\",\"description\":\"D\",\"url\":\"https://example.test/\"},\"twitterCard\":\"summary\"}");
});
