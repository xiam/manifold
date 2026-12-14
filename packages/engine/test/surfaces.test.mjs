import { test } from 'node:test';
import assert from 'node:assert/strict';

// Exercise the machine and syndication renderers with synthetic posts, a
// synthetic registry, and no Astro — the acceptance criterion for #35: these
// surfaces can be produced by a project with an independent identity and
// templates or content. Everything here runs in plain Node, which is also the
// proof that the engine never reached for a framework runtime.
import {
  assertComponentsSurvived,
  assertInertBaseAllowList,
  componentRegions,
  feedSanitiserPolicy,
  markedComponents,
  plainMarkdown,
  withHtmlFallbacks,
} from '@maquinista-dev/manifold/render';
import { renderFeed, renderLlmsFull, renderLlmsIndex, renderRobots, renderSource } from '@maquinista-dev/manifold/surfaces';

/** A second publication's identity, deliberately nothing like this site's. */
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
  Sparkline: {
    htmlFallback: null,
    feedElement: 'svg',
    textFallback: (props) => `[sparkline: ${props.caption}]`,
  },
};

const post = (id, over = {}) => ({
  id,
  filePath: `content/${id}${over.sourceFormat ?? '.md'}`,
  sourceFormat: over.sourceFormat ?? '.md',
  body: over.body ?? `Body of ${id}.\n`,
  title: over.title ?? id,
  description: over.description ?? `About ${id}.`,
  pubDate: over.pubDate ?? new Date('2026-03-04T00:00:00.000Z'),
  ...(over.updatedDate ? { updatedDate: over.updatedDate } : {}),
  tags: over.tags ?? [],
  draft: false,
  placeholder: false,
});

const text = (response) => response.text();

test('renderRobots comments the project\'s welcome and derives the sitemap from the origin', async () => {
  const body = await text(renderRobots({ site: SITE, preamble: ['Welcome.', '', '  A named crawler'] }));

  assert.equal(
    body,
    ['# Welcome.', '#', '#   A named crawler', '', 'User-agent: *', 'Allow: /', '', 'Sitemap: https://example.test/sitemap-index.xml', ''].join('\n'),
  );

  // No welcome at all is a valid robots.txt, not a crash.
  assert.match(await text(renderRobots({ site: SITE })), /^\nUser-agent: \*\n/);

  // A newline inside one entry ends the comment, so project prose would become
  // a live crawl directive. Every physical line is commented, not every entry.
  const broken = await text(renderRobots({ site: SITE, preamble: ['Welcome\nDisallow: /private'] }));
  assert.match(broken, /# Welcome\n# Disallow: \/private\n/);
  assert.doesNotMatch(broken, /^Disallow:/m);
});

test('renderLlmsIndex lists every post absolutely, and escapes a title that could break the link', async () => {
  const body = await text(
    renderLlmsIndex({
      posts: [post('second', { title: 'A [bracketed] title' }), post('first')],
      site: SITE,
    }),
  );

  assert.match(body, /^# Example\n\n> A second consumer\.\n/, 'the site description is collapsed to one line');
  assert.match(body, /Content is licensed CC0 1\.0 — https:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/\nNo rights reserved\.\nDo as you like\./);
  assert.match(body, /- \[A \\\[bracketed\\\] title\]\(https:\/\/example\.test\/posts\/second\/\): About second\./);
  // Order is the caller's; the renderer never re-sorts.
  assert.ok(body.indexOf('/posts/second/') < body.indexOf('/posts/first/'));
});

test('renderLlmsFull flattens an .mdx body through the project\'s registry', async () => {
  const body = await text(
    renderLlmsFull({
      posts: [
        post('with-a-component', {
          sourceFormat: '.mdx',
          body: 'import S from "../s";\n\nBefore.\n\n<Sparkline caption="rising" />\n\nAfter.\n',
          updatedDate: new Date('2026-03-05T00:00:00.000Z'),
        }),
      ],
      site: SITE,
      registry: REGISTRY,
    }),
  );

  assert.match(body, /Published: 2026-03-04\nUpdated: 2026-03-05\nURL: https:\/\/example\.test\/posts\/with-a-component\//);
  assert.match(body, /\[sparkline: rising\]/, 'the component became what the registry says it means');
  assert.doesNotMatch(body, /import S/, 'the import did not survive');
  assert.match(body, /Before\./);

  // An unregistered component is refused rather than silently dropped.
  assert.throws(
    () =>
      renderLlmsFull({
        posts: [post('x', { sourceFormat: '.mdx', body: '<Unknown />\n' })],
        site: SITE,
        registry: REGISTRY,
      }),
    /not registered in the component registry/,
  );
});

test('renderSource claims the format without touching the bytes', async () => {
  const source = '---\ntitle: T\n---\n\nBody with \ttabs and \u00a0nbsp.\n';
  const response = renderSource(source);

  assert.equal(response.headers.get('Content-Type'), 'text/markdown; charset=utf-8');
  assert.equal(await response.text(), source, 'verbatim means verbatim');
});

test('plainMarkdown returns a .md body untouched', () => {
  const body = 'Ordinary *Markdown* with a {brace} and a <Tag/> in prose.\n';
  assert.equal(plainMarkdown(body, { where: 'x.md', mdx: false, registry: REGISTRY }), body);
});

test('the feed sanitiser policy is a base a project may widen but never weaken', () => {
  const base = feedSanitiserPolicy();
  assert.ok(base.allowedTags.includes('math'), 'MathML is base policy — an equation is markup');
  assert.ok(!base.allowedTags.includes('svg'), 'SVG is a project extension, not base');
  assert.deepEqual(base.allowedAttributes['*'], ['id', 'data-component']);
  assert.equal(base.parser.lowerCaseAttributeNames, false, 'viewBox must keep its case');

  const widened = feedSanitiserPolicy({ tags: ['svg', 'p'], attributes: { svg: ['viewBox'], a: ['rel'] } });
  assert.ok(widened.allowedTags.includes('svg'));
  assert.equal(widened.allowedTags.filter((tag) => tag === 'p').length, 1, 'a duplicate addition is merged, not repeated');
  assert.deepEqual(widened.allowedAttributes.svg, ['viewBox']);
  assert.deepEqual(widened.allowedAttributes.a, ['href', 'title', 'rel'], 'additions extend the base entry');
  assert.deepEqual(feedSanitiserPolicy().allowedAttributes.a, ['href', 'title'], 'the base was not mutated');

  // The gate is a positive allow-list: everything not vetted-inert is refused,
  // and each refusal names what it refused. A scripting, fetching, or animation
  // element is refused for the same reason as any element nobody vetted — it is
  // not on the list — which is the whole point of an allow-list over a deny-list.
  const notInert = /is not one of the elements the feed has vetted as inert/;
  const refusals = [
    [{ tags: ['script'] }, notInert],
    [{ tags: ['iframe'] }, notInert],
    [{ tags: ['object'] }, notInert],
    [{ tags: ['animate'] }, notInert],
    [{ tags: ['use'] }, notInert],
    [{ tags: ['foreignObject'] }, notInert],
    [{ tags: ['sv g'] }, /is not an element name/],
    [{ tags: ['reader-beacon'] }, /is a custom-element name/],
    // Attribute refusals fire on a tag the gate already admits, so the attribute
    // check is what runs: `p` is base, `g` is vetted-inert.
    [{ attributes: { p: ['onclick'] } }, /`onclick` on <p> is an event handler/],
    [{ attributes: { p: ['style'] } }, /carries styling into the reader/],
    [{ attributes: { g: ['href'] } }, /`href` on <g> names a URL/],
    [{ attributes: { img: ['srcset'] } }, /`srcset` on <img> names a URL/],
  ];
  for (const [extension, expected] of refusals) {
    assert.throws(() => feedSanitiserPolicy(extension), expected, `${JSON.stringify(extension)} should be refused`);
  }
});

test('a name-level allow-list is not enough: values are checked too', async () => {
  // `fill` is a geometry attribute this site's diagrams use, and is inert with a
  // colour in it. The same attribute naming a third-party paint server is a
  // fetch from a surface that makes none, so the value decides, not the name.
  const feed = (html) =>
    renderFeed({
      posts: [post('p')],
      site: SITE,
      registry: REGISTRY,
      sanitiserExtension: { tags: ['svg', 'path'], attributes: { path: ['d', 'fill'] } },
      renderBody: () => html,
    });

  await assert.rejects(
    () => feed('<svg><path d="M0 0" fill="url(https://tracker.invalid/x.svg#p)"/></svg>'),
    /posts\/p: `fill="url\(https:\/\/tracker\.invalid\/x\.svg#p\)"` on <path> references https:\/\/tracker\.invalid\/x\.svg#p, which is outside this document/,
  );
  // A scheme inside the reference is the same refusal: the target is not `#…`.
  // The whole attribute is quoted back, so the message is unambiguous even when
  // the reference itself is malformed enough to truncate.
  await assert.rejects(
    () => feed('<svg><path d="M0 0" fill="url(javascript:alert(1))"/></svg>'),
    // Refused by the closed function grammar before the reference rule even
    // looks: `alert()` is not one of the inert functions a value may call.
    /`fill="url\(javascript:alert\(1\)\)"` on <path> calls alert\(\)/,
  );

  // A same-document reference is what a real diagram uses, and passes.
  const ok = await (await feed('<svg><path d="M0 0" fill="url(#gradient)"/></svg>')).text();
  assert.match(ok, /url\(#gradient\)/);

  // Quoted, and with space: the same reference, and the first version of this
  // guard rejected it because the optional quote backtracked past the `#`.
  for (const value of ["url('#gradient')", "url( '#gradient' )", 'url(  #gradient  )']) {
    const quoted = await (await feed(`<svg><path d="M0 0" fill="${value}"/></svg>`)).text();
    assert.match(quoted, /gradient/, `${value} is a same-document reference and must pass`);
  }
});

test('the value guard reads url() references, not any text that looks like a scheme', async () => {
  // `title="Data: details"` is prose. A context-free scan for `data:` refused it.
  const xml = await (
    await renderFeed({
      posts: [post('p')],
      site: SITE,
      registry: REGISTRY,
      renderBody: () =>
        '<p><a href="/x/" title="Data: details">a</a>' +
        '<a href="/y/" title="Read URL(https://elsewhere.test/docs)">b</a></p>',
    })
  ).text();
  assert.match(xml, /Data: details/);
  // `url()` is a reference in a CSS-valued attribute and a word in prose. The
  // check has to know which attribute it is reading.
  assert.match(xml, /Read URL\(https:/);
});

test('a feed item may link anywhere but may not fetch from anywhere', async () => {
  const feed = (html) =>
    renderFeed({ posts: [post('p')], site: SITE, registry: REGISTRY, renderBody: () => html });

  // A link is followed by a person; an image is fetched by every reader that
  // opens the item, so only the second is a third-party request.
  const xml = await (await feed('<p><a href="https://elsewhere.test/cited">cited</a></p>')).text();
  assert.match(xml, /https:\/\/elsewhere\.test\/cited/);

  await assert.rejects(
    () => feed('<p><img src="https://tracker.invalid/pixel.gif" alt=""></p>'),
    /would make every reader of this item fetch from https:\/\/tracker\.invalid/,
  );
  // Protocol-relative is the same request wearing a relative URL.
  await assert.rejects(
    () => feed('<p><img src="//tracker.invalid/pixel.gif" alt=""></p>'),
    /fetch from https:\/\/tracker\.invalid/,
  );
  // The site's own images are unaffected.
  const own = await (await feed('<p><img src="/_astro/x.webp" alt=""></p>')).text();
  assert.match(own, /https:\/\/example\.test\/_astro\/x\.webp/);
});

test('an <iframe> fallback reaches the feed as sanitised markup, and is judged like any other', async () => {
  // Regression: sanitize-html 2.17.6 and 2.17.7 escaped the fallback
  // markup inside a discarded <iframe> to text; 2.18.0 restores it as
  // sanitised markup. That restored markup is what reaches the feed, so the
  // same rules apply to it: this is the case that made the bump Incompatible
  // (an off-origin image there passed as text on 0.2.3 and is refused now).
  const feed = (html) =>
    renderFeed({ posts: [post('p')], site: SITE, registry: REGISTRY, renderBody: () => html });

  const xml = await (
    await feed(
      '<iframe src="https://video.test/e">Watch <strong>it</strong> <a href="/v/">here</a>' +
        '<a href="javascript:alert(1)">js</a><script>alert(1)</script><img src="/poster.webp" alt=""></iframe>',
    )
  ).text();
  // Restored as markup, absolutised, and still sanitised.
  assert.match(xml, /&lt;strong&gt;it&lt;\/strong&gt;/);
  assert.match(xml, /&lt;a href=&quot;https:\/\/example\.test\/v\/&quot;&gt;here/);
  assert.match(xml, /&lt;img src=&quot;https:\/\/example\.test\/poster\.webp&quot;/);
  assert.doesNotMatch(xml, /javascript:|alert\(1\)|iframe/);

  await assert.rejects(
    () => feed('<iframe src="https://video.test/e">Poster <img src="https://video.test/poster.jpg" alt=""></iframe>'),
    /posts\/p: <img src="https:\/\/video\.test\/poster\.jpg"> would make every reader of this item fetch from https:\/\/video\.test/,
  );
});

test('a feed item leaves with every URL absolute, footnotes included', async () => {
  const xml = await (
    await renderFeed({
      posts: [post('a')],
      site: SITE,
      registry: REGISTRY,
      renderBody: () =>
        '<p><a href="#user-content-fn-1">1</a> <a href="/other/">o</a> <img src="../img.webp" alt=""></p>',
    })
  ).text();

  // The base is the post's own URL: a footnote resolved against the site root
  // would send every reader to the home page instead of to the footnote.
  assert.match(xml, /https:\/\/example\.test\/posts\/a\/#user-content-fn-1/);
  assert.match(xml, /https:\/\/example\.test\/other\//);
  assert.match(xml, /https:\/\/example\.test\/posts\/img\.webp/);

  // Already absolute stays put.
  const cited = await (
    await renderFeed({
      posts: [post('a')],
      site: SITE,
      registry: REGISTRY,
      renderBody: () => '<p><a href="https://elsewhere.test/x">e</a></p>',
    })
  ).text();
  assert.match(cited, /https:\/\/elsewhere\.test\/x/);
});

test('assertComponentsSurvived refuses an item with a hole where a component was', () => {
  const rendered = '<figure data-component="Sparkline"><svg></svg></figure>';
  assert.deepEqual(markedComponents(rendered), ['Sparkline']);
  assertComponentsSurvived({ rendered, sanitised: rendered, slug: 'a-post', registry: REGISTRY });

  const refuse = (over) =>
    assertComponentsSurvived({ rendered, sanitised: rendered, slug: 'a-post', registry: REGISTRY, ...over });

  assert.throws(
    () => refuse({ rendered: '<div data-component="Ghost"></div>', sanitised: '<div data-component="Ghost"></div>' }),
    /posts\/a-post: <Ghost> is not registered/,
  );

  // The marker survives sanitising even when the render inside it does not —
  // which is the whole reason `feedElement` is checked separately.
  assert.throws(
    () => refuse({ sanitised: '<figure data-component="Sparkline"></figure>' }),
    /is not inside it in the feed/,
  );

  // The inventory comes from the rendered item, so a component the sanitiser
  // discarded whole cannot answer by being absent. Asking the sanitised output
  // what is in it would have found nothing to check and passed.
  assert.throws(() => refuse({ sanitised: '<p>nothing left</p>' }), /rendered 1 time\(s\) but 0 survived/);

  // `feedElement` is looked for inside the component's own region. An unrelated
  // <svg> elsewhere in the item is not evidence that this one rendered.
  assert.throws(
    () => refuse({ sanitised: '<figure data-component="Sparkline"></figure><svg>elsewhere</svg>' }),
    /is not inside it in the feed/,
  );
});

test('componentRegions bounds a component at its own markup, nested or self-closing', () => {
  const html = '<figure data-component="Outer"><figure data-component="Inner"><svg/></figure></figure><img data-component="Void">';
  const regions = componentRegions(html);

  assert.deepEqual(regions.map((r) => r.name), ['Outer', 'Inner', 'Void']);
  assert.equal(html.slice(regions[1].start, regions[1].end), '<figure data-component="Inner"><svg/></figure>');
  assert.equal(html.slice(regions[0].start, regions[0].end).endsWith('</figure></figure>'), true);
  // A void element has no end tag; its region is the start tag alone.
  assert.equal(html.slice(regions[2].start, regions[2].end), '<img data-component="Void">');
});

test('structure is read as parsed HTML, not as substrings', async () => {
  // A marker-shaped string inside another attribute is text, not a marker.
  const prose = '<p title=\'literal data-component="Sparkline" text\'>ordinary</p>';
  assert.deepEqual(componentRegions(prose), []);

  // The required feedElement must be that element, not something that starts
  // like it: `<pre>` is not `<p>`.
  const registry = { Widget: { htmlFallback: null, feedElement: 'p', textFallback: () => '[w]' } };
  const marked = '<figure data-component="Widget"><pre>code</pre></figure>';
  assert.throws(
    () => assertComponentsSurvived({ rendered: marked, sanitised: marked, slug: 'p', registry }),
    /its <p> is not inside it in the feed/,
  );
  assertComponentsSurvived({
    rendered: '<figure data-component="Widget"><p>real</p></figure>',
    sanitised: '<figure data-component="Widget"><p>real</p></figure>',
    slug: 'p',
    registry,
  });

  // And an inert extension attribute cannot shield the real fetching one.
  await assert.rejects(
    () =>
      renderFeed({
        posts: [post('p')],
        site: SITE,
        registry: REGISTRY,
        sanitiserExtension: { attributes: { img: ['data-src'] } },
        renderBody: () => '<p><img data-src="/placeholder.png" src="https://tracker.invalid/pixel.gif" alt=""></p>',
      }),
    /fetch from https:\/\/tracker\.invalid/,
  );
});

test('the last substring readers are gone: spoofed markers and shielded attributes', async () => {
  const registry = {
    Widget: {
      htmlFallback: () => '<p title=\'data-component="Widget" not really\'>gone</p>',
      feedElement: 'p',
      textFallback: () => '[w]',
    },
  };
  // Marker-shaped text inside another attribute is not a marker, so a fallback
  // cannot spoof its own identity and vanish from both the output and the check.
  assert.throws(
    () => withHtmlFallbacks('<div data-component="Widget">a</div>', registry),
    /returned markup that does not carry data-component="Widget"/,
  );

  // A relative `src` behind an inert `data-src` is still absolutised, and then
  // judged. The pattern version rewrote the decoy and left this one relative.
  await assert.rejects(
    () =>
      renderFeed({
        posts: [post('p')],
        site: SITE,
        registry: REGISTRY,
        sanitiserExtension: { attributes: { img: ['data-src'] } },
        renderBody: () => '<p><img data-src="/decoy.png" src="//tracker.invalid/pixel.gif" alt=""></p>',
      }),
    /fetch from https:\/\/tracker\.invalid/,
  );
});

test('an extension value may call only inert functions, whatever CSS adds next', async () => {
  const feed = (html, extension) =>
    renderFeed({ posts: [post('p')], site: SITE, registry: REGISTRY, sanitiserExtension: extension, renderBody: () => html });

  // The grammar is closed: a function nobody enumerated is refused because it is
  // not allowed, not because someone thought of it. Both of these fetch.
  await assert.rejects(
    () => feed('<svg><path d="M0 0" mask="image-set(\'https://tracker.invalid/x.png\')"/></svg>',
               { tags: ['svg', 'path'], attributes: { path: ['d', 'mask'] } }),
    /calls image-set\(\), which is not one of the inert functions/,
  );
  // And it applies to every attribute the extension added, so an attribute
  // nobody classified as CSS-valued — `shape-inside` — is covered too.
  await assert.rejects(
    () => feed('<svg><path d="M0 0" shape-inside="url(https://tracker.invalid/s.svg)"/></svg>',
               { tags: ['svg', 'path'], attributes: { path: ['d', 'shape-inside'] } }),
    /references https:\/\/tracker\.invalid\/s\.svg, which is outside this document/,
  );

  // Colour and geometry — what a diagram's attributes actually contain — pass.
  const svg = { tags: ['svg', 'g', 'path'], attributes: { g: ['transform'], path: ['d', 'fill', 'stroke'] } };
  const ok = await (
    await feed('<svg><g transform="translate(10,20)"><path d="M0 0" fill="rgb(1,2,3)" stroke="#abc"/></g></svg>', svg)
  ).text();
  assert.match(ok, /translate\(10,20\)/);
  assert.match(ok, /rgb\(1,2,3\)/);
});

test('an extension may not name something a reader document could run', () => {
  // A hyphen makes it a custom element, and `is` is the other door into the
  // same upgrade path. Neither element has to do anything itself: being namable
  // by a reader's own registry is enough.
  assert.throws(() => feedSanitiserPolicy({ tags: ['reader-beacon'] }), /is a custom-element name/);
  assert.throws(() => feedSanitiserPolicy({ attributes: { p: ['is'] } }), /names a customized built-in/);
});

test('a function is found at every depth, and only where the value is CSS', async () => {
  const feed = (html, extension) =>
    renderFeed({ posts: [post('p')], site: SITE, registry: REGISTRY, sanitiserExtension: extension, renderBody: () => html });

  // Nesting is the ordinary shape of a CSS value. The previous scan consumed the
  // `rgb(` delimiter and so never saw the `var(` immediately inside it.
  await assert.rejects(
    () => feed('<svg><path d="M0 0" fill="rgb(var(--reader-color))"/></svg>',
               { tags: ['svg', 'path'], attributes: { path: ['d', 'fill'] } }),
    /calls var\(\), which is not one of the inert functions/,
  );

  // Nested *safe* functions are still safe.
  const ok = await (
    await feed('<svg><path d="M0 0" fill="rgb(calc(1 + 1),2,3)"/></svg>',
               { tags: ['svg', 'path'], attributes: { path: ['d', 'fill'] } })
  ).text();
  assert.match(ok, /rgb\(calc/);

  // An accessible name is prose, not a stylesheet. Only a presentation
  // attribute is parsed as CSS.
  const label = await (
    await feed('<svg aria-label="Response f(t)"><path d="M0 0"/></svg>',
               { tags: ['svg', 'path'], attributes: { svg: ['aria-label'], path: ['d'] } })
  ).text();
  assert.match(label, /Response f\(t\)/);
});

test('an extension widens the element it names, and no other', async () => {
  // Adding `title` on <svg> must not reclassify the base policy's <a title>.
  const xml = await (
    await renderFeed({
      posts: [post('p')],
      site: SITE,
      registry: REGISTRY,
      sanitiserExtension: { tags: ['svg'], attributes: { svg: ['title'] } },
      renderBody: () => '<p><a href="/x/" title="Read f(x)">link</a></p>',
    })
  ).text();
  assert.match(xml, /Read f\(x\)/);
});

test('a component cannot pass on the evidence of the component inside it', async () => {
  const registry = {
    Outer: { htmlFallback: null, feedElement: 'svg', textFallback: () => '[o]' },
    Inner: { htmlFallback: null, feedElement: 'svg', textFallback: () => '[i]' },
  };
  const feed = (html) =>
    renderFeed({ posts: [post('p')], site: SITE, registry, sanitiserExtension: { tags: ['svg'] }, renderBody: () => html });

  // Outer's own <svg> is inside a <script>, which the allow-list discards.
  // Inner's survives — and it is Inner's evidence, not Outer's.
  await assert.rejects(
    () =>
      feed(
        '<figure data-component="Outer"><script><svg></svg></script>' +
          '<p data-component="Inner"><svg></svg></p></figure>',
      ),
    /<Outer> rendered but its <svg> is not inside it in the feed/,
  );

  // A nested pair where each has its own evidence is fine.
  const ok = await (
    await feed('<figure data-component="Outer"><svg>o</svg><p data-component="Inner"><svg>i</svg></p></figure>')
  ).text();
  // Escaped, because a feed item's content is XML-escaped markup.
  assert.match(ok, /data-component=&quot;Inner&quot;/);
});

test('a fallback cannot observe an unreadable prop by any spelling', () => {
  // Reading is not the only way to look. A descriptor hands back `undefined`
  // for a prop that has no value until the module runs, and a fallback that
  // branches on it produced thinner text with the build still green.
  const registry = {
    Widget: {
      htmlFallback: null,
      feedElement: 'svg',
      textFallback: (props) =>
        Object.getOwnPropertyDescriptor(props, 'caption')?.value ? '[widget]' : '[widget: caption missing]',
    },
  };
  assert.throws(
    () => plainMarkdown('<Widget caption={computed} />\n', { where: 'x.mdx', mdx: true, registry }),
    /the text fallback for <Widget> reads `caption`/,
  );
});

test('a paint reference cannot hide behind CSS escapes or an inherited base', async () => {
  const feed = (html, extension) =>
    renderFeed({ posts: [post('p')], site: SITE, registry: REGISTRY, sanitiserExtension: extension, renderBody: () => html });
  const svg = { tags: ['svg', 'path'], attributes: { path: ['d', 'fill'] } };

  // `url(` is a CSS token, and any character in it may be written as an escape.
  for (const spelling of ['u\\72l(https://tracker.invalid/x)', '\\75rl(https://tracker.invalid/x)']) {
    await assert.rejects(
      () => feed(`<svg><path d="M0 0" fill="${spelling}"/></svg>`, svg),
      /outside this document/,
      `${spelling} is url() written differently`,
    );
  }

  // A base attribute names no resource itself and moves every relative
  // reference under it, so it cannot be added at all.
  assert.throws(
    () => feedSanitiserPolicy({ attributes: { svg: ['xml:base'] } }),
    /`xml:base` on <svg> names a URL/,
  );
});

test('a nested fallback under a replaced component is gone on purpose', async () => {
  // Outer's fallback replaces Outer and everything in it, Inner included. The
  // survival accounting has to agree with that rather than demand a component
  // the fallback deliberately discarded.
  const registry = {
    Outer: {
      htmlFallback: () => '<figure data-component="Outer"><svg>replaced</svg></figure>',
      feedElement: 'svg',
      textFallback: () => '[o]',
    },
    Inner: { htmlFallback: () => '<span data-component="Inner"><svg/></span>', feedElement: 'svg', textFallback: () => '[i]' },
  };
  const xml = await (
    await renderFeed({
      posts: [post('p')],
      site: SITE,
      registry,
      sanitiserExtension: { tags: ['svg'] },
      renderBody: () => '<div data-component="Outer"><em data-component="Inner">deep</em></div>',
    })
  ).text();

  assert.match(xml, /replaced/);
  assert.doesNotMatch(xml, /deep/, "the inner component went with what replaced it");
});

test('a fallback that drops its own marker fails rather than disappearing', () => {
  const registry = {
    ...REGISTRY,
    Widget: { htmlFallback: () => '<p>fallback</p>', feedElement: 'p', textFallback: () => '[w]' },
  };
  assert.throws(
    () => withHtmlFallbacks('<div data-component="Widget">a</div>', registry),
    /returned markup that does not carry data-component="Widget"/,
  );
});

test('a nested fallback still runs when the component around it has none', () => {
  const registry = {
    Outer: { htmlFallback: null, feedElement: 'div', textFallback: () => '[o]' },
    Inner: {
      htmlFallback: (rendered) => `<span data-component="Inner"><svg>${rendered.includes('deep')}</svg></span>`,
      feedElement: 'svg',
      textFallback: () => '[i]',
    },
  };
  const out = withHtmlFallbacks('<div data-component="Outer"><em data-component="Inner">deep</em></div>', registry);

  assert.match(out, /<span data-component="Inner"><svg>true<\/svg><\/span>/);
  assert.match(out, /^<div data-component="Outer">/, 'the outer component is untouched');
});

test('every instance must survive, not merely one of its name', async () => {
  const rendered = '<figure data-component="Sparkline"><svg>a</svg></figure><figure data-component="Sparkline"><svg>b</svg></figure>';
  assertComponentsSurvived({ rendered, sanitised: rendered, slug: 'p', registry: REGISTRY });

  assert.throws(
    () =>
      assertComponentsSurvived({
        rendered,
        sanitised: '<figure data-component="Sparkline"><svg>a</svg></figure>',
        slug: 'p',
        registry: REGISTRY,
      }),
    /<Sparkline> rendered 2 time\(s\) but 1 survived/,
  );
});

test('withHtmlFallbacks replaces a component\'s region, and leaves a null entry alone', () => {
  const registry = {
    ...REGISTRY,
    Widget: {
      htmlFallback: (rendered) => `<figure data-component="Widget"><svg>${rendered.length}</svg></figure>`,
      feedElement: 'svg',
      textFallback: () => '[widget]',
    },
  };
  const html = '<figure data-component="Sparkline"><svg>keep</svg></figure><div data-component="Widget">a</div>';
  const out = withHtmlFallbacks(html, registry);

  assert.match(out, /<figure data-component="Sparkline"><svg>keep<\/svg><\/figure>/, 'a null htmlFallback carries the render verbatim');
  assert.match(out, /<figure data-component="Widget"><svg>36<\/svg><\/figure>/, 'the fallback saw its own rendered region');
  assert.doesNotMatch(out, /<div data-component="Widget">a<\/div>/);
});

test('renderFeed sanitises what the project rendered, and never trusts it', async () => {
  const rendered = new Map([
    ['safe', '<p>Fine <a href="/elsewhere/">link</a>.</p>'],
    ['nasty', '<p>Text</p><script>steal()</script><p onclick="x()" style="color:red">More</p>'],
  ]);

  const response = await renderFeed({
    posts: [post('safe'), post('nasty')],
    site: SITE,
    registry: REGISTRY,
    renderBody: (p) => rendered.get(p.id),
  });
  const xml = await response.text();

  assert.match(xml, /<language>en-GB<\/language>/);
  assert.match(xml, /<copyright>Content licensed CC0 1\.0 — https:\/\/creativecommons\.org\/publicdomain\/zero\/1\.0\/<\/copyright>/);
  // Links left the site absolute.
  assert.match(xml, /https:\/\/example\.test\/elsewhere\//);
  // Nothing executable or styling reached the item, whatever the project handed over.
  assert.doesNotMatch(xml, /steal\(\)/);
  assert.doesNotMatch(xml, /onclick/);
  assert.doesNotMatch(xml, /color:red/);
  assert.match(xml, /More/, 'the element survived; only its dangerous attributes were dropped');
});

test('renderFeed escapes project scalars rather than letting them become XML', async () => {
  const xml = await (
    await renderFeed({
      posts: [post('p')],
      site: {
        ...SITE,
        lang: 'en & <oops>',
        contentLicense: { ...SITE.contentLicense, name: 'R&D <grant>' },
      },
      registry: REGISTRY,
      renderBody: () => '<p>Body.</p>',
    })
  ).text();

  assert.match(xml, /<language>en &amp; &lt;oops&gt;<\/language>/);
  assert.match(xml, /<copyright>Content licensed R&amp;D &lt;grant&gt; —/);
  assert.doesNotMatch(xml, /<oops/, 'a project string never becomes an element');
});

test('an executable-scheme link cannot execute in a reader, and the scheme set is stated not inherited', async () => {
  // P1 for href/src: the whole defence that a `javascript:`/`data:`/`vbscript:`
  // link is inert is the scheme allow-list, which the policy now states rather
  // than borrowing from sanitize-html's default. If that line is ever dropped or
  // widened, this fails.
  const xml = await (
    await renderFeed({
      posts: [post('p')],
      site: SITE,
      registry: REGISTRY,
      renderBody: () =>
        '<p>' +
        '<a href="javascript:alert(1)">js</a>' +
        '<a href="JavaScript:alert(1)">js-cased</a>' +
        '<a href="data:text/html,<b>x</b>">data</a>' +
        '<a href="vbscript:msgbox(1)">vb</a>' +
        '<a href="https://ok.test/cited">cited</a>' +
        '<a href="mailto:a@b.test">mail</a>' +
        '</p>',
    })
  ).text();

  assert.doesNotMatch(xml, /javascript:/i, 'a javascript: scheme is stripped, in any case');
  assert.doesNotMatch(xml, /data:text\/html/i, 'a data: scheme is stripped');
  assert.doesNotMatch(xml, /vbscript:/i, 'a vbscript: scheme is stripped');
  // The link elements survive; only their dangerous targets are removed. (A
  // feed item's content is entity-escaped, so the text node reads `&gt;js-cased&lt;`.)
  assert.match(xml, /js-cased/, 'the link element survives; only its target is dropped');
  // Ordinary and inert schemes a post may legitimately link are kept — the pin
  // is the current set, not a narrower one, so it changes no shipped byte.
  assert.match(xml, /https:\/\/ok\.test\/cited/, 'an ordinary link survives');
  assert.match(xml, /mailto:a@b\.test/, 'an inert scheme survives');
});

test('the extension tag gate is a positive allow-list, closed against an animation element', () => {
  // The deny-list this replaced accepted `animateColor` — an SVG animation
  // element the HTML parser adjusts `animatecolor` to, which can rewrite another
  // element's attribute after load. A hostile extension adding it plus its
  // animation attributes must be refused at the gate, before any sanitisation.
  assert.throws(
    () =>
      feedSanitiserPolicy({
        tags: ['svg', 'animateColor'],
        attributes: { animateColor: ['attributeName', 'values', 'dur', 'repeatCount'] },
      }),
    /<animateColor> is not one of the elements the feed has vetted as inert/,
    'an animation element is refused because it is not on the inert allow-list, not because someone listed it',
  );
  // The refusal is uniform: the gate does not enumerate dangers, it enumerates
  // safety, so an element nobody vetted fails the same way whatever it is.
  for (const tag of ['animate', 'set', 'mpath', 'use', 'image', 'feImage', 'script', 'marquee']) {
    assert.throws(() => feedSanitiserPolicy({ tags: [tag] }), /not one of the elements the feed has vetted as inert/, `${tag} should be refused`);
  }
  // Both consumers' real extensions succeed: inlined-SVG geometry and
  // the second consumer's <aside> are on the vetted-inert list.
  assert.doesNotThrow(() =>
    feedSanitiserPolicy({
      tags: ['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'marker', 'title', 'desc'],
    }),
  );
  assert.doesNotThrow(() => feedSanitiserPolicy({ tags: ['aside'] }));
  // Re-adding a base tag is still a harmless no-op, not a refusal.
  assert.doesNotThrow(() => feedSanitiserPolicy({ tags: ['p', 'blockquote'] }));
});

test('the extension attribute gate is a positive allow-list, closed against a fetching attribute', async () => {
  // `attributionsrc` is a standards-defined attribute the browser fetches in the
  // background when set — and it is not in the URL-bearing deny-list, so a deny-list
  // gate let it through. The positive gate refuses it because it is not classified
  // inert, not because someone remembered to forbid it.
  assert.throws(
    () => feedSanitiserPolicy({ attributes: { img: ['attributionsrc'] } }),
    /`attributionsrc` on <img> is not one of the attributes the feed has vetted as inert/,
  );
  // The refusal is uniform across fetching attributes nobody vetted.
  for (const attr of ['attributionsrc', 'ping', 'fetchpriority', 'imagesrcset']) {
    // (of these, only `ping` is in the URL-bearing set; the rest fail the positive
    // gate — the point is that none reaches the feed whatever the deny-list knew.)
    assert.throws(() => feedSanitiserPolicy({ attributes: { a: [attr] } }), /(not one of the attributes the feed has vetted as inert|names a URL)/, `${attr} should be refused`);
  }
  // And the value is never preserved: rendering refuses before sanitisation.
  await assert.rejects(
    () =>
      renderFeed({
        posts: [post('p')],
        site: SITE,
        registry: REGISTRY,
        sanitiserExtension: { attributes: { img: ['attributionsrc'] } },
        renderBody: () => '<p><img src="/local.png" attributionsrc="https://tracker.invalid/register" alt=""></p>',
      }),
    /`attributionsrc` on <img> is not one of the attributes the feed has vetted as inert/,
  );
  // The inert categories a real consumer uses all pass: SVG geometry (structural),
  // presentation (value-guarded), ARIA/role, and data-*.
  assert.doesNotThrow(() =>
    feedSanitiserPolicy({
      tags: ['svg', 'g', 'path', 'circle', 'rect', 'text', 'marker'],
      attributes: {
        svg: ['xmlns', 'viewBox', 'width', 'height', 'role', 'aria-labelledby', 'fill'],
        g: ['transform', 'stroke', 'stroke-width', 'opacity'],
        path: ['d', 'fill', 'stroke', 'stroke-linecap', 'stroke-dasharray'],
        circle: ['cx', 'cy', 'r'],
        rect: ['x', 'y', 'rx', 'ry'],
        text: ['font-size', 'font-family', 'text-anchor', 'dx', 'dy'],
        marker: ['markerWidth', 'markerHeight', 'refX', 'refY', 'orient', 'markerUnits'],
        a: ['rel', 'data-note'],
      },
    }),
  );
});

test('the base allow-list is inert by construction: a URL-bearing base attribute stops the build', () => {
  // The stop condition, executable. The real base passes — importing the engine
  // already ran this once — and a base that grows a URL-bearing attribute fails
  // loudly, naming it, rather than shipping an attribute no downstream pass
  // resolves.
  const base = feedSanitiserPolicy().allowedAttributes; // base only: no extension merged
  assert.doesNotThrow(() => assertInertBaseAllowList(base));

  // The invariant is positive: a base attribute the engine has not classified
  // inert fails closed, so a fetching attribute a URL deny-list would miss —
  // `attributionsrc`, whose background request no downstream guard covers — is
  // refused on a drifted base, not merely absent from `URL_BEARING`.
  assert.throws(
    () => assertInertBaseAllowList({ ...base, img: [...base.img, 'attributionsrc'] }),
    /`attributionsrc` on <img>, which the engine has not classified inert/,
    'a fetching attribute a deny-list would miss is refused by the positive base gate',
  );
  assert.throws(
    () => assertInertBaseAllowList({ ...base, img: [...base.img, 'poster'] }),
    /`poster` on <img>, which the engine has not classified inert/,
    'a fetching attribute added to the base is refused',
  );
  assert.throws(
    () => assertInertBaseAllowList({ ...base, blockquote: ['cite'] }),
    /`cite` on <blockquote>, which the engine has not classified inert/,
    'even a same-origin-looking citation URL is refused until it is classified or wired',
  );

  // The other way a base attribute can act: a browser parses it as CSS, so its
  // value could name a paint server or call a function the value guard — which
  // runs on extension attributes only — never sees. `fill="url(https://…)"` on a
  // base `svg[fill]` was the reported hole; the invariant now refuses it.
  assert.throws(
    () => assertInertBaseAllowList({ ...base, svg: ['fill'] }),
    /`fill` on <svg>, which a browser parses as CSS/,
    'a CSS-parsed base attribute is refused: its value could carry url() the base never guards',
  );
  assert.throws(
    () => assertInertBaseAllowList({ ...base, p: ['color'] }),
    /`color` on <p>, which a browser parses as CSS/,
  );
  // `background` is both a CSS shorthand and URL-bearing; it is refused as CSS.
  assert.throws(
    () => assertInertBaseAllowList({ ...base, p: ['background'] }),
    /`background` on <p>, which a browser parses as CSS/,
  );
  // The sanction is by pair, never by name: `display` is CSS on most elements but
  // is MathML's enumerated attribute on <math>, so the real base (which carries
  // math[display]) passes, while display on any other element is refused.
  assert.throws(
    () => assertInertBaseAllowList({ ...base, svg: ['display'] }),
    /`display` on <svg>, which a browser parses as CSS/,
  );
  // A genuinely inert addition — neither resource-naming nor CSS — is still fine.
  assert.doesNotThrow(() => assertInertBaseAllowList({ ...base, p: ['lang'] }));
});

test('renderFeed refuses an item whose component the sanitiser emptied', async () => {
  // The wrapper is not on the allow-list, so sanitising discards it and the
  // marker with it. Asking the sanitised item what it contains would find
  // nothing and pass — which is why the inventory is taken before.
  await assert.rejects(
    () =>
      renderFeed({
        posts: [post('p')],
        site: SITE,
        registry: REGISTRY,
        renderBody: () => '<section data-component="Sparkline"><svg></svg></section>',
      }),
    /posts\/p: <Sparkline> rendered 1 time\(s\) but 0 survived into the feed/,
  );
});

// --- under a site prefix (#28) ----------------------------------------------
//
// The same surfaces with `base` set. The prefix is spelled with a trailing
// slash on purpose: `/kestrel/` and `/kestrel` are one prefix, and the URLs
// must come out canonical either way. Every root-prefix test above runs with
// no `base`, unchanged.

import { assertEveryUrlPrefixed } from './prefixed-urls.mjs';

const PREFIXED = { ...SITE, base: '/kestrel/' };
const ORIGIN = 'https://example.test';

test('under a prefix, the post index and full text carry the prefix in every URL', async () => {
  const posts = [post('second', { sourceFormat: '.mdx', body: 'Before.\n\n<Sparkline caption="up" />\n' }), post('first')];

  const index = await text(renderLlmsIndex({ posts, site: PREFIXED }));
  assert.deepEqual(assertEveryUrlPrefixed(index, ORIGIN, '/kestrel', 'llms.txt'), [
    'https://example.test/kestrel/llms-full.txt',
    'https://example.test/kestrel/posts/second/',
    'https://example.test/kestrel/posts/first/',
  ]);

  const full = await text(renderLlmsFull({ posts, site: PREFIXED, registry: REGISTRY }));
  assert.deepEqual(assertEveryUrlPrefixed(full, ORIGIN, '/kestrel', 'llms-full.txt'), [
    'https://example.test/kestrel/llms.txt',
    'https://example.test/kestrel/posts/second/',
    'https://example.test/kestrel/posts/first/',
  ]);
  assert.match(full, /^URL: https:\/\/example\.test\/kestrel\/posts\/first\/$/m);
});

test('under a prefix, robots.txt claims only the prefix and names the prefixed sitemap', async () => {
  const body = await text(renderRobots({ site: PREFIXED, preamble: ['Welcome.'] }));
  assert.equal(
    body,
    ['# Welcome.', '', 'User-agent: *', 'Allow: /kestrel/', '', 'Sitemap: https://example.test/kestrel/sitemap-index.xml', ''].join('\n'),
  );
  assertEveryUrlPrefixed(body, ORIGIN, '/kestrel', 'robots.txt');
});

test('under a prefix, the feed channel, item links and every resolved body URL carry the prefix', async () => {
  const xml = await (
    await renderFeed({
      posts: [post('first')],
      site: PREFIXED,
      registry: REGISTRY,
      // A document-relative link, a site-root link written with the prefix (as
      // content for a prefixed site writes one), a footnote and a relative image.
      renderBody: () =>
        '<p><a href="../other/">o</a> <a href="/kestrel/about/">a</a> ' +
        '<a href="#user-content-fn-1">1</a> <img src="img.webp" alt=""></p>',
    })
  ).text();

  assert.match(xml, /<channel>.*<link>https:\/\/example\.test\/kestrel\/<\/link>/);
  assert.match(xml, /<item><title>first<\/title><link>https:\/\/example\.test\/kestrel\/posts\/first\/<\/link>/);
  assert.match(xml, /<guid isPermaLink="true">https:\/\/example\.test\/kestrel\/posts\/first\/<\/guid>/);
  const found = assertEveryUrlPrefixed(xml, ORIGIN, '/kestrel', 'rss.xml');
  for (const url of [
    'https://example.test/kestrel/posts/other/',
    'https://example.test/kestrel/about/',
    'https://example.test/kestrel/posts/first/#user-content-fn-1',
    'https://example.test/kestrel/posts/first/img.webp',
  ]) {
    assert.ok(found.includes(url), `the feed item resolves to ${url}`);
  }
});

test('under a prefix, a feed resolves a site-root link as a browser on the page would', async () => {
  // A site-root link without the prefix leaves the site on the page itself, so
  // the feed does not quietly repair it into a link the page does not have.
  // Link verification reports it (#29); the feed tells the same truth.
  const xml = await (
    await renderFeed({
      posts: [post('first')],
      site: PREFIXED,
      registry: REGISTRY,
      renderBody: () => '<p><a href="/about/">a</a></p>',
    })
  ).text();
  assert.match(xml, /href=&quot;https:\/\/example\.test\/about\/&quot;/);

  // The same-origin fetch rule compares origins, not prefixes: an image
  // elsewhere on this origin is still no third-party request.
  await renderFeed({
    posts: [post('first')],
    site: PREFIXED,
    registry: REGISTRY,
    renderBody: () => '<p><img src="/elsewhere/img.webp" alt=""></p>',
  });
  await assert.rejects(
    renderFeed({
      posts: [post('first')],
      site: PREFIXED,
      registry: REGISTRY,
      renderBody: () => '<p><img src="https://tracker.test/p.gif" alt=""></p>',
    }),
    /would make every reader of this item fetch from https:\/\/tracker\.test/,
  );
});

test('a root base spelled "/" or "" emits exactly the bytes of no base at all', async () => {
  const posts = [post('second'), post('first')];
  const surfaces = async (site) => [
    await text(renderLlmsIndex({ posts, site })),
    await text(renderLlmsFull({ posts, site, registry: REGISTRY })),
    await text(renderRobots({ site, preamble: ['Hi.'] })),
    await text(await renderFeed({ posts, site, registry: REGISTRY, renderBody: () => '<p><a href="../x/">x</a></p>' })),
  ];
  const bare = await surfaces(SITE);
  assert.deepEqual(await surfaces({ ...SITE, base: '/' }), bare);
  assert.deepEqual(await surfaces({ ...SITE, base: '' }), bare);
});

test('a site prefix the normaliser refuses stops every surface, naming the input', async () => {
  const bad = { ...SITE, base: 'kestrel' };
  assert.throws(() => renderLlmsIndex({ posts: [post('a')], site: bad }), /base "kestrel" does not start with "\/"/);
  assert.throws(() => renderRobots({ site: bad }), /base "kestrel"/);
  await assert.rejects(
    renderFeed({ posts: [post('a')], site: bad, registry: REGISTRY, renderBody: () => '' }),
    /base "kestrel"/,
  );
});

/**
 * Whether a crawler may fetch `path` under one robots group, by RFC 9309: the
 * longest matching rule wins and `Allow` wins a tie; `*` matches any sequence
 * and a trailing `$` anchors. A literal star in the request is compared in its
 * percent-encoded form, `%2A`, the spelling the RFC gives a literal star.
 */
function robotsAllows(rules, path) {
  const target = path.replace(/\*/g, '%2A');
  let best = { length: -1, allow: true };
  for (const [kind, pattern] of rules) {
    const anchored = pattern.endsWith('$');
    const body = anchored ? pattern.slice(0, -1) : pattern;
    const source = body.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    if (!new RegExp(`^${source}${anchored ? '$' : ''}`).test(target)) continue;
    const allow = kind === 'Allow';
    if (pattern.length > best.length || (pattern.length === best.length && allow)) best = { length: pattern.length, allow };
  }
  return best.allow;
}

test('under a prefix holding a literal star, robots.txt allows only the prefix when merged into a host Disallow: /', async () => {
  for (const base of ['/k*', '/k%2A', '/k%2a']) {
    const body = await text(renderRobots({ site: { ...SITE, base } }));
    const allow = body.match(/^Allow: (.*)$/m)[1];
    assert.equal(allow, '/k%2A/', `${base}: the Allow value is literal pattern text`);
    assert.match(body, /^Sitemap: https:\/\/example\.test\/k\*\/sitemap-index\.xml$/m, `${base}: the sitemap URL is unchanged`);

    // The host's own policy, with this file's rule merged into it.
    const merged = [['Disallow', '/'], ['Allow', allow]];
    assert.equal(robotsAllows(merged, '/keep-private/'), false, `${base}: a path outside the prefix stays disallowed`);
    assert.equal(robotsAllows(merged, '/k*/page/'), true, `${base}: the prefix itself is allowed`);
  }
  // The control: the same merge with the star left as a wildcard leaks.
  assert.equal(robotsAllows([['Disallow', '/'], ['Allow', '/k*/']], '/keep-private/'), true);
  // An ordinary prefix and the root are unchanged.
  assert.match(await text(renderRobots({ site: PREFIXED })), /^Allow: \/kestrel\/$/m);
  assert.match(await text(renderRobots({ site: SITE })), /^Allow: \/$/m);
});
