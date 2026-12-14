/**
 * Focused tests for the prefix scan over a built site,
 * scripts/lib/site-prefix.mjs. Nothing here builds anything:
 * scripts/check-consumers.mjs and scripts/check-project-site.mjs run the scan
 * over real prefixed builds, with negative controls.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  cssUrls,
  insidePrefix,
  layoutFindings,
  layoutKey,
  pageFindings,
  pageUrl,
  patchedBuild,
  prefixedBuildFindings,
  sameOriginUrls,
  stylesheetFindings,
  surfaceFindings,
  urlAttributes,
} from '../lib/site-prefix.mjs';

const origin = 'https://kestrel.example';
const base = '/kestrel';
const at = { origin, base };

const page = (body, head = `<link rel="canonical" href="${origin}${base}/guides/quick-start/">`) =>
  `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

test('insidePrefix matches by whole segment, and everything is inside the root', () => {
  assert.equal(insidePrefix('/kestrel', base), true);
  assert.equal(insidePrefix('/kestrel/', base), true);
  assert.equal(insidePrefix('/kestrel/guides/x/', base), true);
  assert.equal(insidePrefix('/kestrel-old/', base), false);
  assert.equal(insidePrefix('/', base), false);
  assert.equal(insidePrefix('/outside/', '/'), true);
});

test('pageUrl is where a host serving dist/ at the prefix serves each file', () => {
  assert.equal(pageUrl('index.html', origin, base), 'https://kestrel.example/kestrel/');
  assert.equal(pageUrl('guides/quick-start/index.html', origin, base), 'https://kestrel.example/kestrel/guides/quick-start/');
  assert.equal(pageUrl('404.html', origin, base), 'https://kestrel.example/kestrel/404.html');
  assert.equal(pageUrl('_astro/a.css', origin, '/'), 'https://kestrel.example/_astro/a.css');
});

test('urlAttributes reads href, src, every srcset candidate and decodes entities, not script bodies', () => {
  const html = `<a href="/a/?x=1&amp;y=2">a</a><img src='/i.png' srcset="/i-1.webp 480w, /i-2.webp 960w"><script>var s = ' href="/no/"';</script>`;
  assert.deepEqual(urlAttributes(html), [
    { name: 'href', value: '/a/?x=1&y=2' },
    { name: 'src', value: '/i.png' },
    { name: 'srcset', value: '/i-1.webp' },
    { name: 'srcset', value: '/i-2.webp' },
  ]);
});

test('sameOriginUrls finds absolute URLs on the origin only, without trailing prose punctuation', () => {
  const text = `See ${origin}/kestrel/llms.txt. Not https://kestrel.example.org/x or https://other.example/x; also (${origin}/kestrel/a/).`;
  assert.deepEqual(sameOriginUrls(text, origin), [`${origin}/kestrel/llms.txt`, `${origin}/kestrel/a/`]);
});

test('a prefixed page passes; site-root, relative and absolute links are each judged where a browser lands', () => {
  const clean = page(`<a href="/kestrel/manual/">m</a><a href="../../manual/">r</a><a href="#steps">f</a><a href="https://other.example/">x</a><a href="mailto:a@b.c">m</a>`);
  // three hrefs on the origin: two links and the canonical
  assert.deepEqual(pageFindings('guides/quick-start/index.html', clean, at), { findings: [], checked: 3 });

  const broken = page(`<a href="/manual/">m</a><a href="../../../outside/">r</a><img src="${origin}/i.png">`);
  assert.deepEqual(pageFindings('guides/quick-start/index.html', broken, at).findings, [
    'guides/quick-start/index.html: href "/manual/" resolves to "/manual/", outside the site prefix "/kestrel"',
    'guides/quick-start/index.html: href "../../../outside/" resolves to "/outside/", outside the site prefix "/kestrel"',
    'guides/quick-start/index.html: src "https://kestrel.example/i.png" resolves to "/i.png", outside the site prefix "/kestrel"',
  ]);
});

test('a page must state a prefixed canonical, and an RSS alternate when asked', () => {
  assert.deepEqual(pageFindings('index.html', page('', ''), at).findings, ['index.html: states no canonical link']);
  const unprefixed = pageFindings('index.html', page('', `<link rel="canonical" href="${origin}/">`), at).findings;
  assert.ok(unprefixed.some((f) => /canonical "https:\/\/kestrel\.example\/" is not an absolute URL under the site prefix/.test(f)), unprefixed);
  for (const canonical of [`${base}/`, `https://kestrel.example.org${base}/`]) {
    const findings = pageFindings('index.html', page('', `<link rel="canonical" href="${canonical}">`), at).findings;
    assert.ok(findings.some((f) => f.includes(`canonical "${canonical}" is not an absolute URL under the site prefix`)), findings);
  }
  assert.deepEqual(pageFindings('index.html', page(''), { ...at, feedAlternate: true }).findings, ['index.html: states no RSS alternate link']);
  const feed = `<link rel="canonical" href="${origin}${base}/"><link rel="alternate" type="application/rss+xml" title="T" href="${origin}/rss.xml">`;
  assert.ok(pageFindings('index.html', page('', feed), { ...at, feedAlternate: true }).findings.some((f) => /RSS alternate .* is outside the site prefix/.test(f)));
});

test('attributes are decoded with HTML semantics: &sol; and a numeric reference without its semicolon', () => {
  const findings = pageFindings('about/index.html', page('<a href="&sol;outside&sol;">e</a><a href="&#47outside2&#x2F;">n</a><a href="&sol;kestrel&sol;ok&sol;">k</a>'), at).findings;
  assert.deepEqual(findings, [
    'about/index.html: href "/outside/" resolves to "/outside/", outside the site prefix "/kestrel"',
    'about/index.html: href "/outside2/" resolves to "/outside2/", outside the site prefix "/kestrel"',
  ]);
});

test('inline CSS is read: a style attribute and a <style> element, against the page', () => {
  const body =
    '<div style="background-image:url(/outside.png)"></div><div style="background:url(&quot;/kestrel/ok.png&quot;)"></div>' +
    '<style>.a{background:url(/outside-element.png)}.b{background:url(../ok.png)}</style>';
  assert.deepEqual(pageFindings('about/index.html', page(body), at), {
    findings: [
      'about/index.html: url() "/outside.png" resolves to "/outside.png", outside the site prefix "/kestrel"',
      'about/index.html: url() "/outside-element.png" resolves to "/outside-element.png", outside the site prefix "/kestrel"',
    ],
    checked: 5,
  });
});

test('cssUrls reads CSS tokens: escapes, @import, comments, and strings that are not URLs', () => {
  assert.deepEqual(cssUrls('/* url(/no) */ @import "/a.css"; @imp\\6frt url(/b.css); b{background:url(\\2f outside.png)} c{src:url("/k\\65 strel/f.woff2")}'), [
    '/a.css',
    '/b.css',
    '/outside.png',
    '/kestrel/f.woff2',
  ]);
  // The reviewer's probes, as style attributes: three escapes, one string that is not a URL.
  assert.deepEqual(cssUrls('background-image:u\\72l(/outside.png)', { attribute: true }), ['/outside.png']);
  assert.deepEqual(cssUrls('background-image:url("/out\\\nside.png")', { attribute: true }), ['/outside.png']);
  assert.deepEqual(cssUrls('background-image:url("/**/outside.png")', { attribute: true }), ['/**/outside.png']);
  assert.deepEqual(cssUrls('content:"url(/outside.png)"', { attribute: true }), []);
});

test('cssUrls reaches image-set() candidates and nested rules', () => {
  assert.deepEqual(cssUrls('a{background-image:image-set(url(/outside.png) 1x, "/outside-2x.png" 2x)}'), ['/outside.png', '/outside-2x.png']);
  assert.deepEqual(cssUrls('background-image:-webkit-image-set(u\\72l(/w.png) 1x)', { attribute: true }), ['/w.png']);
  assert.deepEqual(
    cssUrls('@font-face{font-family:K;src:url(/f.woff2) format("woff2")} @media (min-width:1px){a{background:image-set("/s.png" 1x)}} @supports (display:grid){b{mask:url(/m.svg)}} c{content:"url(/no)"}'),
    ['/f.woff2', '/s.png', '/m.svg'],
  );
});

test('image-set() escapes are reported in a style attribute, a <style> element and a stylesheet; a prefixed candidate passes', () => {
  const body = '<div style="background-image:image-set(url(/outside.png) 1x)"></div><style>.a{background:image-set(&quot;/kestrel/ok.png&quot; 1x)}.b{background:image-set("/outside-el.png" 1x)}</style>';
  assert.deepEqual(pageFindings('about/index.html', page(body), at).findings, [
    'about/index.html: url() "/outside.png" resolves to "/outside.png", outside the site prefix "/kestrel"',
    'about/index.html: url() "/outside-el.png" resolves to "/outside-el.png", outside the site prefix "/kestrel"',
  ]);
  assert.deepEqual(stylesheetFindings('_astro/a.css', 'a{background:image-set(url(/outside.png) 1x, url(/kestrel/ok.png) 2x)}', at), {
    findings: ['_astro/a.css: url() "/outside.png" resolves to "/outside.png", outside the site prefix "/kestrel"'],
    checked: 2,
  });
});

test('a page with CSS-escape probe styles reports each escape and passes the content string', () => {
  const styles = ['background-image:u\\72l(/outside.png)', 'background-image:url(&quot;/out\\\nside.png&quot;)', 'background-image:url(&quot;/**/outside.png&quot;)', 'content:&quot;url(/outside.png)&quot;', 'background-image:u\\72l(/kestrel/ok.png)'];
  const { findings, checked } = pageFindings('about/index.html', page(styles.map((s) => `<div style="${s}"></div>`).join('')), at);
  assert.deepEqual(findings, [
    'about/index.html: url() "/outside.png" resolves to "/outside.png", outside the site prefix "/kestrel"',
    'about/index.html: url() "/outside.png" resolves to "/outside.png", outside the site prefix "/kestrel"',
    'about/index.html: url() "/**/outside.png" resolves to "/**/outside.png", outside the site prefix "/kestrel"',
  ]);
  assert.equal(checked, 5, 'the canonical, three escapes and the prefixed equivalent; the content string is not a URL');
});

test('JSON-LD and Open Graph URLs are judged as absolute same-origin URLs', () => {
  const head = `<link rel="canonical" href="${origin}${base}/"><meta property="og:url" content="${origin}/"><script type="application/ld+json">{"url":"${origin}${base}/x/"}</script>`;
  assert.deepEqual(pageFindings('index.html', page('', head), at).findings, [
    'index.html: URL "https://kestrel.example/" resolves to "/", outside the site prefix "/kestrel"',
  ]);
});

test('stylesheet url() is resolved against the stylesheet, data: URIs skipped', () => {
  const css = `@font-face{src:url(/kestrel/_astro/K.woff2) format("woff2"),url("/_astro/K.woff")}a{background:url(data:image/png;base64,AA==)}b{background:url(img.png)}`;
  assert.deepEqual(stylesheetFindings('_astro/a.css', css, at), {
    findings: ['_astro/a.css: url() "/_astro/K.woff" resolves to "/_astro/K.woff", outside the site prefix "/kestrel"'],
    checked: 3,
  });
});

test('robots.txt Allow and Disallow paths are judged as patterns, Sitemap as a URL', () => {
  const ok = `User-agent: *\nAllow: /kestrel/\nDisallow: /kestrel/private*\n\nSitemap: ${origin}${base}/sitemap-index.xml\n`;
  assert.deepEqual(surfaceFindings('robots.txt', ok, at), { findings: [], checked: 3 });
  const bad = `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap-index.xml\n`;
  assert.deepEqual(surfaceFindings('robots.txt', bad, at).findings, [
    'robots.txt: URL "https://kestrel.example/sitemap-index.xml" names "/sitemap-index.xml", outside the site prefix "/kestrel"',
    'robots.txt: Allow: "/" is outside the site prefix "/kestrel"',
  ]);
});

test('prefixedBuildFindings refuses a vacuous pass: a missing surface, a surface with no URL, no pages', () => {
  const files = new Map([
    ['index.html', page('', `<link rel="canonical" href="${origin}${base}/">`)],
    ['llms.txt', 'no links here'],
  ]);
  assert.deepEqual(prefixedBuildFindings(files, { ...at, surfaces: ['llms.txt', 'rss.xml'] }).findings, [
    'llms.txt: names no same-origin URL, so nothing in it proves the prefix',
    'rss.xml: was not emitted',
  ]);
  assert.deepEqual(prefixedBuildFindings(new Map(), { ...at, surfaces: [] }).findings, ['the build has no HTML page to check']);
  assert.throws(() => prefixedBuildFindings(files, { origin, base: '/', surfaces: [] }), /needs a prefix/);
});

test('layoutKey drops an asset content hash only under _astro/', () => {
  assert.equal(layoutKey('_astro/doctor-output.CH88C2LH_Z1fFkvw.webp'), '_astro/doctor-output.webp');
  assert.equal(layoutKey('_astro/_..BNLSuGWh.css'), '_astro/_..css');
  assert.equal(layoutKey('downloads/kestrel.example.toml'), 'downloads/kestrel.example.toml');
});

test('layoutFindings: same files, hashed assets matched by name and counted, no prefix directory', () => {
  const root = new Map([['index.html', ''], ['_astro/a.AAAAAAAA.css', ''], ['_astro/i.BBBB_CCCC.webp', ''], ['_astro/i.BBBB_DDDD.webp', '']]);
  const same = new Map([['index.html', ''], ['_astro/a.EEEEEEEE.css', ''], ['_astro/i.BBBB_FFFF.webp', ''], ['_astro/i.BBBB_GGGG.webp', '']]);
  assert.deepEqual(layoutFindings(root, same, base), []);
  const moved = new Map([['kestrel/index.html', ''], ['_astro/a.EEEEEEEE.css', ''], ['_astro/i.BBBB_FFFF.webp', ''], ['extra.html', '']]);
  assert.deepEqual(layoutFindings(root, moved, base), [
    'kestrel/index.html: the prefixed build wrote a "kestrel/" directory; dist/ must hold no prefix directory',
    '_astro/i.webp: 2 file(s) in the root build, 1 in the prefixed build',
    'extra.html: emitted by the prefixed build but not by the root build',
    'index.html: emitted by the root build but not by the prefixed build',
    'kestrel/index.html: emitted by the prefixed build but not by the root build',
  ]);
});

test('patchedBuild changes one file in a copy and refuses a target that is not there', () => {
  const files = new Map([['llms.txt', Buffer.from(`](${origin}${base}/a/) ](${origin}${base}/b/)`)]]);
  const patched = patchedBuild(files, 'llms.txt', `${origin}${base}/`, `${origin}/`);
  assert.equal(patched.get('llms.txt'), `](${origin}/a/) ](${origin}${base}/b/)`);
  assert.ok(Buffer.isBuffer(files.get('llms.txt')), 'the original map is unchanged');
  assert.throws(() => patchedBuild(files, 'llms.txt', 'absent', 'x'), /control precondition/);
  assert.throws(() => patchedBuild(files, 'rss.xml', 'a', 'b'), /no rss\.xml/);
});
