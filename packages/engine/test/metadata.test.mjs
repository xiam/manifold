import { test } from 'node:test';
import assert from 'node:assert/strict';

// Exercise the metadata builders with fabricated page/site/post data and no HTML
// template — the #34 acceptance that the engine prepares the discovery record and
// JSON-LD, and templates only emit it. These assert the exact shapes the layouts
// depend on, so a template can be replaced without changing the engine.
import { buildDiscovery, composePageTitle, serializeJsonLd } from '@maquinista-dev/manifold/metadata';

const SITE = { site: 'https://example.test', title: 'Example', lang: 'en', author: 'A. Writer' };
const page = { url: new URL('https://example.test/some/page/'), title: 'A Page', description: 'About the page.' };

test('composePageTitle appends the site to a page title, or uses the site alone at home', () => {
  assert.equal(composePageTitle('A Page', 'Example'), 'A Page — Example');
  assert.equal(composePageTitle('', 'Example'), 'Example');
  assert.equal(composePageTitle(undefined, 'Example'), 'Example');
});

test('serializeJsonLd escapes < so a value cannot close the script block', () => {
  assert.equal(serializeJsonLd({ x: '</script>' }), '{"x":"\\u003c/script>"}');
});

test('a none request produces website OG and no JSON-LD', () => {
  const d = buildDiscovery({ page, structuredData: { kind: 'none' }, site: SITE });
  assert.equal(d.openGraph.type, 'website');
  assert.equal(d.openGraph.siteName, 'Example');
  assert.equal(d.openGraph.title, 'A Page — Example');
  assert.equal(d.openGraph.description, 'About the page.');
  assert.equal(d.openGraph.url.href, 'https://example.test/some/page/');
  assert.equal(d.canonical.href, 'https://example.test/some/page/');
  assert.equal(d.twitterCard, 'summary');
  assert.equal('jsonLd' in d, false, 'none emits no JSON-LD');
});

test('a profile request builds ProfilePage+Person from the site identity, website OG', () => {
  const d = buildDiscovery({ page, structuredData: { kind: 'profile' }, site: SITE });
  assert.equal(d.openGraph.type, 'website');
  assert.deepEqual(d.jsonLd, {
    '@context': 'https://schema.org',
    '@type': 'ProfilePage',
    url: 'https://example.test/some/page/',
    inLanguage: 'en',
    mainEntity: { '@type': 'Person', name: 'A. Writer', url: 'https://example.test/' },
  });
});

test('profile Person carries email and sameAs only when the site supplies them', () => {
  const withBoth = buildDiscovery({
    page,
    structuredData: { kind: 'profile' },
    site: { ...SITE, contact: 'writer@example.test', sameAs: ['https://elsewhere.test/@writer'] },
  });
  assert.deepEqual(withBoth.jsonLd.mainEntity, {
    '@type': 'Person',
    name: 'A. Writer',
    url: 'https://example.test/',
    email: 'writer@example.test',
    sameAs: ['https://elsewhere.test/@writer'],
  });

  // Each is independent: supplying one must not conjure the other.
  const emailOnly = buildDiscovery({ page, structuredData: { kind: 'profile' }, site: { ...SITE, contact: 'w@example.test' } });
  assert.equal(emailOnly.jsonLd.mainEntity.email, 'w@example.test');
  assert.equal('sameAs' in emailOnly.jsonLd.mainEntity, false);

  // Blank and empty are not claims: they are omitted, not published as "" / [].
  for (const site of [
    { ...SITE, contact: '', sameAs: [] },
    { ...SITE, contact: '   ' },
  ]) {
    const person = buildDiscovery({ page, structuredData: { kind: 'profile' }, site }).jsonLd.mainEntity;
    assert.equal('email' in person, false, 'a blank contact publishes no email');
    assert.equal('sameAs' in person, false, 'an empty sameAs publishes no claim');
  }
});

test('a post request builds a BlogPosting and article OG; optional fields appear only when set', () => {
  const post = {
    title: 'Post',
    description: 'A post.',
    pubDate: new Date('2026-02-03T00:00:00.000Z'),
    updatedDate: new Date('2026-02-04T00:00:00.000Z'),
    tags: ['web', 'demos'],
  };
  const d = buildDiscovery({ page, structuredData: { kind: 'post', post }, site: SITE });
  assert.equal(d.openGraph.type, 'article');
  assert.deepEqual(d.jsonLd, {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: 'Post',
    description: 'A post.',
    datePublished: '2026-02-03T00:00:00.000Z',
    dateModified: '2026-02-04T00:00:00.000Z',
    keywords: 'web, demos',
    url: 'https://example.test/some/page/',
    mainEntityOfPage: { '@type': 'WebPage', '@id': 'https://example.test/some/page/' },
    inLanguage: 'en',
    author: { '@type': 'Person', name: 'A. Writer' },
    publisher: { '@type': 'Person', name: 'A. Writer' },
  });

  // No updatedDate, no tags → dateModified and keywords are omitted, not empty.
  const bare = buildDiscovery({
    page,
    structuredData: { kind: 'post', post: { title: 'B', description: 'b', pubDate: new Date('2026-01-01T00:00:00.000Z'), tags: [] } },
    site: SITE,
  });
  assert.equal('dateModified' in bare.jsonLd, false);
  assert.equal('keywords' in bare.jsonLd, false);
});

// --- under a site prefix (#28) ----------------------------------------------

import { assertEveryUrlPrefixed } from './prefixed-urls.mjs';

test('under a prefix, the profile Person names the prefixed home and every JSON-LD URL carries the prefix', () => {
  const site = { ...SITE, base: '/kestrel/', contact: 'a@example.test', sameAs: ['https://social.example/@a'] };
  const about = { url: new URL('https://example.test/kestrel/about/'), title: 'About', description: 'Who.' };

  const profile = buildDiscovery({ page: about, structuredData: { kind: 'profile' }, site });
  assert.equal(profile.jsonLd.mainEntity.url, 'https://example.test/kestrel/');
  assertEveryUrlPrefixed(serializeJsonLd(profile), 'https://example.test', '/kestrel', 'profile');
  // A same-person link elsewhere keeps the URL the site declared.
  assert.deepEqual(profile.jsonLd.mainEntity.sameAs, ['https://social.example/@a']);

  const post = { title: 'T', description: 'D', pubDate: new Date('2026-03-04T00:00:00Z'), tags: [] };
  const postPage = { url: new URL('https://example.test/kestrel/posts/t/'), title: 'T', description: 'D' };
  const record = buildDiscovery({ page: postPage, structuredData: { kind: 'post', post }, site });
  const found = assertEveryUrlPrefixed(serializeJsonLd(record), 'https://example.test', '/kestrel', 'post');
  assert.ok(found.every((url) => url === 'https://example.test/kestrel/posts/t/'));
});

test('a root base spelled "/" or "" names the bare origin, exactly as no base does', () => {
  for (const base of ['/', '']) {
    const d = buildDiscovery({ page, structuredData: { kind: 'profile' }, site: { ...SITE, base } });
    assert.equal(d.jsonLd.mainEntity.url, 'https://example.test/');
  }
  assert.throws(
    () => buildDiscovery({ page, structuredData: { kind: 'profile' }, site: { ...SITE, base: 'kestrel' } }),
    /base "kestrel"/,
  );
});
