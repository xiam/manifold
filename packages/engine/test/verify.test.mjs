import { test } from 'node:test';
import assert from 'node:assert/strict';

// The engine-owned assertions, exercised as what they are: pure functions from
// bytes to findings. No filesystem, no HTTP, no reporter — which is the property
// that lets a consuming project run them over its own build and decide for
// itself what a finding means (#36).
import {
  catalogOutputsEmitted,
  draftFileEmitted,
  draftLeaks,
  draftOutputsAbsent,
  feedStatesLicence,
  pageStatesLicence,
  referenceTargetsResolve,
  textStatesLicence,
} from '@maquinista-dev/manifold/verify';
import { buildDocumentCatalog, normalizeDocument } from '@maquinista-dev/manifold/content';

// A licence is passed in, never assumed: the engine checks that a surface states
// whatever licence the caller grants, and the site owns which licence that is.
const CC_BY_4 = { name: 'CC BY 4.0', deed: 'https://creativecommons.org/licenses/by/4.0/' };

test('draftLeaks finds a draft mentioned on a published surface', () => {
  assert.deepEqual(draftLeaks('nothing to see', 'llms.txt', ['secret']), []);

  const found = draftLeaks('… see /posts/secret/ …', 'llms.txt', ['secret', 'other']);
  assert.equal(found.length, 1);
  assert.deepEqual(found[0], {
    guideline: 'Draft exclusion',
    where: 'llms.txt',
    detail: 'contains draft slug "secret" — drafts must not reach any generated surface',
  });
});

test('draftFileEmitted finds a draft that leaks by existing rather than by being named', () => {
  // The raw-source surface publishes a draft in full while containing no
  // reference to its own slug, so scanning contents could never see it.
  assert.equal(draftFileEmitted('posts/secret.md', ['secret']).length, 1);
  assert.equal(draftFileEmitted('posts/secret/index.html', ['secret']).length, 1);

  // A slug may carry directories of its own, matched as a contiguous run.
  assert.equal(draftFileEmitted('posts/series/secret/index.html', ['series/secret']).length, 1);
  assert.equal(draftFileEmitted('posts/series/other/index.html', ['series/secret']).length, 0);

  // Whole segments only: a published post is not a draft because its name
  // contains one.
  assert.deepEqual(draftFileEmitted('posts/notes-on-drafts/index.html', ['drafts']), []);

  // Windows separators are paths too.
  assert.equal(draftFileEmitted('posts\\secret\\index.html', ['secret']).length, 1);

  // One finding per draft, not per matching segment.
  assert.equal(draftFileEmitted('posts/secret/secret/index.html', ['secret']).length, 1);
});

test('licence evidence only counts where a reader receives it (#3)', () => {
  const link = '<a rel="license" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>';
  const text = 'Text and code under CC BY 4.0.';
  const findings = (markup) => pageStatesLicence({ markup, text }, '/p/index.html', CC_BY_4);

  // The three shapes that used to pass while offering the reader nothing. The
  // assertion's own message calls prose without a link "a claim rather than an
  // offer" — a link nobody receives is the same thing one layer down.
  assert.equal(findings(`<p>x</p><!-- ${link} -->`).length, 1, 'a deed link inside a comment is not an offer');
  assert.equal(findings(`<template>${link}</template>`).length, 1, 'a deed link inside <template> renders nothing');
  for (const tag of ['script', 'style', 'noscript']) {
    assert.equal(findings(`<${tag}>${link}</${tag}>`).length, 1, `a deed link inside <${tag}> renders nothing`);
  }

  // Self-closing syntax on a NON-VOID element is ignored by HTML, so the
  // element runs on and swallows what follows. Honouring the slash would close
  // the region early and accept exactly the false evidence this rejects.
  for (const tag of ['script', 'style', 'template', 'noscript']) {
    assert.equal(findings(`<${tag}/>${link}`).length, 1, `<${tag}/> does not close in HTML, so the link is inside it`);
  }

  // Raw-text and escapable-raw-text elements: inside these, `<a …>` is TEXT.
  // An HTML5 tree parse produces no anchor node at all, so no reader can follow
  // it. Checked as a family, in both positions, because a review found one of
  // these (`<noframes>`) and sweeping the rest against an HTML5 tree parser
  // found six more leaking identically — the instance was not the bug, the
  // omission of the class was.
  for (const tag of ['title', 'textarea', 'xmp', 'noembed', 'noframes', 'iframe', 'plaintext']) {
    assert.equal(
      findings(`<html><head><${tag}>${link}</${tag}></head><body>x</body></html>`).length,
      1,
      `a deed link inside <${tag}> in head is raw text, not an anchor`,
    );
    assert.equal(
      findings(`<html><head><title>t</title></head><body><${tag}>${link}</${tag}></body></html>`).length,
      1,
      `a deed link inside <${tag}> in body is raw text, not an anchor`,
    );
  }

  // `<head>` is the case where a textual reading and a browser disagree, and
  // the browser is what a reader gets. HTML relocates an `<a>` out of head —
  // checked against an HTML5 tree parser, which leaves head empty and puts the
  // anchor in body — so this link IS rendered and IS evidence. An earlier draft
  // of this test asserted a finding here and was wrong.
  assert.deepEqual(findings(`<html><head>${link}</head><body>x</body></html>`), []);

  // HTML lets a document omit both `</head>` and `<body>`: head ends at the
  // first element that cannot be in it. A parser waiting for an explicit
  // `</head>` would treat the rest of the document as head and blank a
  // perfectly rendered link.
  assert.deepEqual(findings(`<!doctype html><html><head><title>x</title>${link}</html>`), []);

  // Genuine head content before the transition is still cut.
  assert.equal(findings(`<html><head><title>x</title><style>${link}</style></head><body>y</body></html>`).length, 1);

  // Genuine evidence is untouched.
  assert.deepEqual(findings(`<body>${link}</body>`), []);

  // Excised by parser source range, not by pattern: a `>` inside an attribute
  // value must not end a region early and swallow the real link after it. This
  // is the failure mode a regex excision has, and the reason this uses the
  // parser render.ts already uses.
  assert.deepEqual(findings(`<div title="a > b">${link}</div>`), []);
  assert.equal(findings(`<template data-x="a > b">${link}</template>`).length, 1);

  // An unclosed non-rendered element runs to the end of the document.
  assert.equal(findings(`<p>x</p><template>${link}`).length, 1);

  // draftLeaks deliberately keeps reading raw markup: disclosure and rendering
  // are different questions, and a draft slug in a comment still shipped.
  assert.equal(draftLeaks('<!-- /notes/secret-draft/ -->', 'p', ['secret-draft']).length, 1);
});

test('feedStatesLicence reads the channel its own <copyright>, parsed (#3)', () => {
  const terms = `Text and code under CC BY 4.0. ${CC_BY_4.deed}`;
  const feed = (inner) => feedStatesLicence(`<rss><channel>${inner}</channel></rss>`, '/rss.xml', CC_BY_4);

  assert.deepEqual(feed(`<copyright>${terms}</copyright>`), []);

  // Commented out is absent — the old regex matched inside the comment, so a
  // feed could have its terms removed and still pass.
  assert.equal(feed(`<!-- <copyright>${terms}</copyright> -->`).length, 1);

  // An item's copyright says nothing about the feed; a reader looks at the
  // channel's.
  assert.equal(feed(`<item><copyright>${terms}</copyright></item>`).length, 1);

  // Present but empty is a different finding from absent: it exists, and what
  // it lacks is the name and the deed.
  assert.equal(feed('<copyright></copyright>').length, 2);
});

test('pageStatesLicence needs both the name in prose and a rel="license" link to the deed', () => {
  const good = {
    markup: '<footer><a rel="license" href="https://creativecommons.org/licenses/by/4.0/">terms</a></footer>',
    text: 'Text and code under CC BY 4.0.',
  };
  assert.deepEqual(pageStatesLicence(good, '/about/index.html', CC_BY_4), []);

  // A name broken by non-breaking spaces still counts as named.
  assert.deepEqual(
    pageStatesLicence({ markup: good.markup, text: 'CC&nbsp;BY&nbsp;4.0' }, '/p/index.html', CC_BY_4),
    [],
  );

  // No name in prose: one finding, and the deed link keeps the second away.
  assert.deepEqual(pageStatesLicence({ markup: good.markup, text: 'nothing here' }, '/p/index.html', CC_BY_4), [
    {
      guideline: 'Openness',
      where: '/p/index.html',
      detail:
        'does not name the content licence (CC BY 4.0) — every page carries the footer, so a page ' +
        'without it is a page whose reader was never told the terms',
    },
  ]);

  // A prose mention without the machine-readable link is a claim, not an offer.
  const noLink = pageStatesLicence({ markup: '<footer>CC BY 4.0</footer>', text: 'CC BY 4.0' }, '/p/index.html', CC_BY_4);
  assert.equal(noLink.length, 1);
  assert.match(noLink[0].detail, /has no `rel="license"` link to https:\/\/creativecommons\.org\/licenses\/by\/4\.0\//);

  // A rel="license" that points at the legal code is not the deed.
  const wrongHref = {
    markup: '<a rel="license" href="https://creativecommons.org/licenses/by/4.0/legalcode">terms</a>',
    text: 'CC BY 4.0',
  };
  assert.equal(pageStatesLicence(wrongHref, '/p/index.html', CC_BY_4).length, 1);
});

test('textStatesLicence carries the name and the whole deed URL, never a prefix of it', () => {
  assert.deepEqual(
    textStatesLicence('CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/', 'llms.txt', CC_BY_4, 'why'),
    [],
  );

  // The legal code contains every character of the deed and is a different page.
  const legalcodeOnly = textStatesLicence(
    'CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/legalcode',
    'llms.txt',
    CC_BY_4,
    'this file is read away from the site that served it',
  );
  assert.deepEqual(legalcodeOnly, [
    {
      guideline: 'Openness',
      where: 'llms.txt',
      detail:
        'does not carry the deed URL https://creativecommons.org/licenses/by/4.0/ — ' +
        'this file is read away from the site that served it',
    },
  ]);

  // Trailing sentence punctuation belongs to the sentence, not the URL.
  assert.deepEqual(
    textStatesLicence('CC BY 4.0 at https://creativecommons.org/licenses/by/4.0/.', 'llms.txt', CC_BY_4, 'why'),
    [],
  );

  // The deed at the very start of the text is bounded by the text edge.
  assert.deepEqual(
    textStatesLicence('https://creativecommons.org/licenses/by/4.0/ — CC BY 4.0', 'llms.txt', CC_BY_4, 'why'),
    [],
  );

  // A URL ends before a closing bracket but may begin right after an opening one:
  // the deed wrapped in parentheses is carried.
  assert.deepEqual(
    textStatesLicence('CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)', 'llms.txt', CC_BY_4, 'why'),
    [],
  );

  // A whole token is bounded on the LEFT as well as the right: the deed glued to
  // a longer token — a concatenated prefix, or nested inside a query string — is
  // a different document that merely contains the deed's characters.
  const glued = textStatesLicence(
    'CC BY 4.0 prefixhttps://creativecommons.org/licenses/by/4.0/',
    'llms.txt',
    CC_BY_4,
    'why',
  );
  assert.equal(glued.length, 1);
  assert.match(glued[0].detail, /does not carry the deed URL/);

  const nested = textStatesLicence(
    'CC BY 4.0 https://example.invalid/?next=https://creativecommons.org/licenses/by/4.0/',
    'llms.txt',
    CC_BY_4,
    'why',
  );
  assert.equal(nested.length, 1);
  assert.match(nested[0].detail, /does not carry the deed URL/);

  // An empty deed is no URL any text can carry — a deterministic finding, not a
  // non-terminating scan.
  const emptyDeed = textStatesLicence('CC BY 4.0 everywhere', 'llms.txt', { name: 'CC BY 4.0', deed: '' }, 'why');
  assert.equal(emptyDeed.length, 1);
  assert.match(emptyDeed[0].detail, /does not carry the deed URL/);

  // Neither the name nor the deed: both findings.
  assert.equal(textStatesLicence('no terms at all', 'llms.txt', CC_BY_4, 'why').length, 2);
});

test('feedStatesLicence looks in <copyright>, where a feed reader looks', () => {
  assert.deepEqual(
    feedStatesLicence(
      '<channel><copyright>CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/</copyright></channel>',
      'feed.xml',
      CC_BY_4,
    ),
    [],
  );

  // Terms elsewhere in the XML but not in <copyright> is the surface most likely
  // to be the only copy a reader has going unlabelled.
  assert.deepEqual(feedStatesLicence('<channel><title>CC BY 4.0</title></channel>', 'feed.xml', CC_BY_4), [
    {
      guideline: 'Openness',
      where: 'feed.xml',
      detail:
        'has no <copyright> element — the feed carries whole posts, so it is the surface most likely to be ' +
        'the only copy a reader has',
    },
  ]);
});

// --- Document-relative and prefixed links (#29) ------------------------------------

const SITE = 'https://docs.example.dev';

const page = (collection, id, draft = false) =>
  normalizeDocument(collection, {
    id,
    filePath: `src/content/${collection}/${id}.md`,
    body: `# ${id}\n`,
    data: { title: id, description: `about ${id}`, draft },
  });

/**
 * One publication at two depths: `/guides/a/` and `/reference/b/c/`, each with
 * an `other` page one level up from it, a draft, granted sources for guides and
 * one download. Paths are prefix-free; `base` is the only difference between
 * the two catalogs.
 */
const catalogAt = (base) =>
  buildDocumentCatalog({
    site: SITE,
    base,
    collections: [
      { collection: 'guides', documents: [page('guides', 'a'), page('guides', 'other'), page('guides', 'draft', true)] },
      { collection: 'reference', documents: [page('reference', 'b/c'), page('reference', 'b/other')] },
    ],
    resolvePath: (d) => `/${d.collection}/${d.id}/`,
    resolveSource: (d) => (d.collection === 'guides' ? { path: `/${d.collection}/${d.id}.md`, body: d.body } : undefined),
    resources: [{ kind: 'local', id: 'kit', path: '/downloads/kit.zip', mediaType: 'application/zip', title: 'Kit' }],
  });

/** The build: prefix-free whatever the base, because dist/ holds no prefix directory. */
const emitted = [
  'index.html',
  'guides/a/index.html',
  'guides/a.md',
  'guides/other/index.html',
  'guides/other.md',
  'reference/b/c/index.html',
  // reference/b/other is deliberately missing, so a link that reaches it is reported.
  'downloads/kit.zip',
];
const renderedIds = (d) => (d.collection === 'guides' && d.id === 'a' ? ['steps'] : undefined);
const A = { collection: 'guides', id: 'a' };
const C = { collection: 'reference', id: 'b/c' };

const linkFindings = (catalog, references) =>
  referenceTargetsResolve(catalog, references, { inventory: emitted, renderedIds }).map((f) => f.detail);
const link = (href, from) => ({ source: 's', target: { kind: 'href', href }, ...(from === undefined ? {} : { from }) });

test('a relative href resolves against its from page: one href, two depths, two targets', () => {
  const root = catalogAt();
  assert.deepEqual(linkFindings(root, [link('../other/', A)]), []);
  assert.deepEqual(linkFindings(root, [link('../other/', C)]), [
    'link "../other/" (resolved to "/reference/b/other/"): page "/reference/b/other/" of "reference/b/other" was not ' +
      'emitted — expected "reference/b/other/index.html" or "reference/b/other.html"',
  ]);
  // A path `from` is the same page as the identity whose page it is.
  assert.deepEqual(linkFindings(root, [link('../other/', { path: '/guides/a/' })]), []);
  // At the root prefix a climb past the root clamps there, exactly as a browser does.
  assert.deepEqual(linkFindings(root, [link('../../../guides/a/', A)]), []);
});

test('a fragment-only href is checked against the from page\'s rendered ids', () => {
  const root = catalogAt();
  assert.deepEqual(linkFindings(root, [link('#steps', A), link('#steps', { path: '/guides/a/' })]), []);
  assert.deepEqual(linkFindings(root, [link('#nope', A), link('#', A)]), [
    'link "#nope" (resolved to "/guides/a/#nope"): "guides/a" rendered no element with id "nope"',
    'link "#" (resolved to "/guides/a/#") has an empty fragment',
  ]);
});

test('a relative href needs from, and a from that names no published page is a finding', () => {
  const root = catalogAt();
  assert.deepEqual(linkFindings(root, [link('../other/')]), [
    'link "../other/" is relative and needs a source page (`from`) to resolve against',
  ]);
  assert.deepEqual(
    linkFindings(root, [
      link('../other/', { collection: 'guides', id: 'draft' }),
      link('../other/', { collection: 'guides', id: 'missing' }),
      link('../other/', { collection: 'guides', id: 1 }),
      link('../other/', { path: 'guides/a/' }),
      link('../other/', { path: '/guides/../a/' }),
      link('../other/', { path: '/guides/a/#x' }),
      link('../other/', null),
    ]),
    [
      'source page "guides/draft" is a draft document — a draft is never published, so nothing links from it',
      'source page "guides/missing" names no catalog document',
      'source page {"collection":"guides","id":1} needs a string collection and id',
      'source page path "guides/a/" is not site-root-relative (it must start with exactly one "/")',
      'source page path "/guides/../a/" has a dot segment',
      'source page path "/guides/a/#x" carries a query or fragment',
      'source page null is neither a document identity nor a { path }',
    ],
  );
});

test('site-root and absolute hrefs do not need from; a given from is still validated', () => {
  const root = catalogAt();
  const contextFree = ['/guides/a/#steps', `${SITE}/guides/other/`, 'https://elsewhere.example.org/x', '/downloads/kit.zip'];
  for (const href of contextFree) {
    assert.deepEqual(linkFindings(root, [link(href)]), [], href);
    assert.deepEqual(linkFindings(root, [link(href, C)]), [], `${href} from reference/b/c`);
  }
  // A wrong from is reported once; the root href is still checked on its own terms.
  assert.deepEqual(linkFindings(root, [link('/guides/missing/', { collection: 'guides', id: 'draft' })]), [
    'source page "guides/draft" is a draft document — a draft is never published, so nothing links from it',
    'link "/guides/missing/" names nothing in the build output — expected "guides/missing/index.html" or "guides/missing.html"',
  ]);
  // Document and resource targets need no from either.
  assert.deepEqual(
    referenceTargetsResolve(root, [{ source: 's', from: A, target: { kind: 'resource', id: 'kit' } }], { inventory: emitted }),
    [],
  );
});

test('a relative href is judged as written before it is resolved', () => {
  // The parser would silently turn `\` into `/`, drop a tab, and read `%2e%2e` as `..`.
  const root = catalogAt();
  const table = [
    ['..\\other\\', 'contains whitespace, a control character, or a backslash, which the URL parser silently rewrites'],
    ['../oth er/', 'contains whitespace, a control character, or a backslash, which the URL parser silently rewrites'],
    ['../other/\t', 'contains whitespace, a control character, or a backslash, which the URL parser silently rewrites'],
    [' ../other/', 'is neither site-root-relative nor an absolute https: URL'],
    ['../other/?x', 'carries a query; a static page is selected by its path'],
    ['../other/?', 'carries a query; a static page is selected by its path'],
    ['%2e%2e/other/', 'is not in canonical URL form — the URL parser reads "%2e%2e" as a dot segment'],
    ['../café/', 'is not in canonical URL form — the URL parser reads "café" as "caf%C3%A9"'],
    ['#a"b', 'is not in canonical URL form — the URL parser reads fragment "a\\"b" as "a%22b"'],
    ['../oth%2Fer/', '(resolved to "/guides/oth%2Fer/") percent-encodes a separator, query, fragment, whitespace, or control character'],
    ['../oth%zzer/', '(resolved to "/guides/oth%zzer/") has a malformed percent-escape'],
  ];
  for (const [href, why] of table) {
    assert.deepEqual(linkFindings(root, [link(href, A)]), [`link ${JSON.stringify(href)} ${why}`], href);
  }
  // Intended `./` and `../` segments are resolved, not refused.
  assert.deepEqual(linkFindings(root, [link('./../other/./', A), link('../a.md', A), link('./', A)]), []);
});

test('a scheme-prefixed href is judged as absolute even when malformed, never as relative', () => {
  // Regression: `https://%` must not throw out of the whole batch,
  // and `https:#steps` resolved against the from page past the canonical rule.
  for (const base of [undefined, '/kestrel']) {
    const catalog = catalogAt(base);
    for (const href of ['https://%', 'https://[invalid]/', 'https:', 'https:#steps']) {
      for (const from of [A, undefined]) {
        assert.deepEqual(
          linkFindings(catalog, [link(href, from)]),
          [`link ${JSON.stringify(href)} is neither site-root-relative nor an absolute https: URL`],
          `${href} at ${base ?? '/'} ${from ? 'with' : 'without'} from`,
        );
      }
    }
    // The same-looking relative control still resolves.
    assert.deepEqual(linkFindings(catalog, [link('../a/#steps', A)]), [], `../a/#steps at ${base ?? '/'}`);
  }
});

test('under a prefix every link form lands inside it, and the prefix is stripped before the inventory', () => {
  const kestrel = catalogAt('/kestrel/');
  assert.equal(kestrel.base, '/kestrel');
  const outside = (written, resolved) =>
    `link ${JSON.stringify(written)}${resolved === undefined ? '' : ` (resolved to ${JSON.stringify(resolved)})`} ` +
    'names a path outside the site prefix "/kestrel" — a browser would leave the site';
  const table = [
    // [href, from, expected finding or null]
    ['../other/', A, null], // sibling page
    ['../../', A, null], // parent: the site root, index.html
    ['../a.md', A, null], // a granted source
    ['../../downloads/kit.zip', A, null], // a resource
    ['../a/#steps', A, null], // a fragment
    ['#steps', A, null],
    ['../guides/a/', { path: '/' }, outside('../guides/a/', '/guides/a/')], // from the landing page, one level up leaves
    ['guides/a/', { path: '/' }, null],
    ['../other/', C, 'link "../other/" (resolved to "/kestrel/reference/b/other/"): page "/reference/b/other/" of ' +
      '"reference/b/other" was not emitted — expected "reference/b/other/index.html" or "reference/b/other.html"'],
    ['../../../outside/', A, outside('../../../outside/', '/outside/')], // climbs above the prefix
    ['../../../kestrel/guides/a/', A, null], // climbs out and back in: it lands inside
    ['/kestrel/guides/a/', undefined, null],
    ['/kestrel/guides/a/index.html', undefined, null], // one output file
    ['/kestrel/', undefined, null],
    ['/kestrel', undefined, null], // the bare prefix; the host redirects it to /kestrel/
    ['/guides/a/', undefined, outside('/guides/a/')],
    ['/kestrel-old/guides/a/', undefined, outside('/kestrel-old/guides/a/')],
    ['/', undefined, outside('/')],
    [`${SITE}/kestrel/guides/a/#steps`, undefined, null],
    [`${SITE}/guides/a/`, undefined, outside(`${SITE}/guides/a/`)],
    [SITE, undefined, outside(SITE)],
    ['https://elsewhere.example.org/guides/a/', undefined, null], // another origin: no prefix rule
    ['/kestrel/guides/missing/', undefined,
      'link "/kestrel/guides/missing/" names nothing in the build output — expected "guides/missing/index.html" or "guides/missing.html"'],
  ];
  for (const [href, from, why] of table) {
    assert.deepEqual(linkFindings(kestrel, [link(href, from)]), why === null ? [] : [why], `${href} from ${JSON.stringify(from)}`);
  }
});

test('a correctly linked prefixed build reports nothing', () => {
  const kestrel = catalogAt('/kestrel');
  // The synthetic build stands in for a real prefixed one: dist/ is prefix-free.
  const complete = [...emitted, 'reference/b/other/index.html'];
  const references = [
    link('../other/', A),
    link('../other/', C),
    link('#steps', A),
    link('../../downloads/kit.zip', A),
    link('guides/a/#steps', { path: '/' }),
    link('/kestrel/guides/other/'),
    link(`${SITE}/kestrel/reference/b/c/`),
    { source: 's', target: { kind: 'document', collection: 'reference', id: 'b/other' } },
    { source: 's', target: { kind: 'resource', id: 'kit' } },
  ];
  assert.deepEqual(
    [
      ...catalogOutputsEmitted(kestrel, complete),
      ...draftOutputsAbsent(kestrel, complete),
      ...referenceTargetsResolve(kestrel, references, { inventory: complete, renderedIds }),
    ],
    [],
  );
});
