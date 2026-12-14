import { test } from 'node:test';
import assert from 'node:assert/strict';

// Exercise the content model + policy with synthetic posts and NO HTML template,
// proving the acceptance criterion for #33: the core can load and prepare
// publishable content on its own, and reproduces the current publication
// decisions (draft exclusion, newest-first ordering, the release-gate placeholder
// rule, source-format identification, and normalization).
import { z } from 'astro/zod';
import {
  publishedOnly,
  newestFirst,
  isPublishedPlaceholder,
  sourceExtension,
  sourceHref,
  postSchema,
  normalizePost,
  normalizeBase,
  joinBase,
  normalizePublicationPath,
  normalizeDocument,
  buildDocumentCatalog,
} from '@maquinista-dev/manifold/content';

// Astro's real `image()` returns a Zod schema for a resolved asset; the schema
// calls `.optional()` on it, so the test stub must be a Zod type, not a plain
// object. A loose object schema is enough to exercise the heroImage/heroAlt rule.
const imageStub = () => z.object({ src: z.string() });

/** A synthetic admitted post — the shape the schema produces, no Astro runtime. */
const post = (id, over = {}) => ({
  id,
  filePath: `src/content/posts/${id}${over.mdx ? '.mdx' : '.md'}`,
  body: over.body ?? `# ${id}\n`,
  data: {
    title: over.title ?? id,
    description: over.description ?? `about ${id}`,
    pubDate: over.pubDate ?? new Date('2026-01-01'),
    ...(over.updatedDate ? { updatedDate: over.updatedDate } : {}),
    tags: over.tags ?? [],
    draft: over.draft ?? false,
    placeholder: over.placeholder ?? false,
    ...(over.heroImage ? { heroImage: over.heroImage } : {}),
    ...(over.heroAlt ? { heroAlt: over.heroAlt } : {}),
  },
});

test('publishedOnly excludes draft:true and keeps everything else', () => {
  const posts = [post('a'), post('b', { draft: true }), post('c')];
  assert.deepEqual(
    publishedOnly(posts).map((p) => p.id),
    ['a', 'c'],
  );
});

test('newestFirst sorts by pubDate descending, stably, without mutating input', () => {
  const posts = [
    post('old', { pubDate: new Date('2026-01-01') }),
    post('new', { pubDate: new Date('2026-06-01') }),
    post('mid', { pubDate: new Date('2026-03-01') }),
  ];
  const input = [...posts];
  assert.deepEqual(
    newestFirst(posts).map((p) => p.id),
    ['new', 'mid', 'old'],
  );
  assert.deepEqual(posts, input, 'input array is not mutated');

  // Equal pubDate keeps input order (stable) — the tie-break the surfaces rely on.
  const tie = [
    post('first', { pubDate: new Date('2026-02-02') }),
    post('second', { pubDate: new Date('2026-02-02') }),
  ];
  assert.deepEqual(
    newestFirst(tie).map((p) => p.id),
    ['first', 'second'],
  );
});

test('isPublishedPlaceholder is true only for a published placeholder', () => {
  assert.equal(isPublishedPlaceholder(post('p', { placeholder: true })), true);
  assert.equal(isPublishedPlaceholder(post('d', { placeholder: true, draft: true })), false, 'drafted placeholder is not a release hazard');
  assert.equal(isPublishedPlaceholder(post('n')), false);
});

test('sourceExtension / sourceHref read the format from the file, not a guess', () => {
  assert.equal(sourceExtension(post('md-post')), '.md');
  assert.equal(sourceExtension(post('mdx-post', { mdx: true })), '.mdx');
  assert.equal(sourceHref(post('md-post')), '/posts/md-post.md');
  assert.equal(sourceHref(post('mdx-post', { mdx: true })), '/posts/mdx-post.mdx');
  assert.throws(() => sourceExtension({ id: 'x', filePath: 'x.txt' }), /only .md and .mdx/);
});

test('normalizePost flattens an entry into the published model, nesting nothing', () => {
  const hero = { src: '/hero.png', width: 800, height: 600, format: 'png' };
  const flat = normalizePost(
    post('a-post', {
      title: 'A Post',
      description: 'About it.',
      pubDate: new Date('2026-02-03'),
      updatedDate: new Date('2026-02-04'),
      tags: ['web'],
      heroImage: hero,
      heroAlt: 'A hero.',
      body: '# body\n',
    }),
  );

  assert.deepEqual(flat, {
    id: 'a-post',
    filePath: 'src/content/posts/a-post.md',
    sourceFormat: '.md',
    body: '# body\n',
    title: 'A Post',
    description: 'About it.',
    pubDate: new Date('2026-02-03'),
    updatedDate: new Date('2026-02-04'),
    tags: ['web'],
    draft: false,
    placeholder: false,
    heroImage: hero,
    heroAlt: 'A hero.',
  });
  assert.equal('data' in flat, false, 'the framework nesting does not survive normalization');

  // Optional frontmatter stays optional: absent in, absent out — not undefined-valued.
  const bare = normalizePost(post('bare', { mdx: true }));
  assert.equal(bare.sourceFormat, '.mdx');
  assert.equal('updatedDate' in bare, false);
  assert.equal('heroImage' in bare, false);
  assert.equal('heroAlt' in bare, false);

  // An entry with no body is a post with an empty body, not a crash.
  assert.equal(normalizePost({ id: 'b', filePath: 'b.md', data: post('b').data }).body, '');

  // A post whose source cannot be published verbatim is refused here, once,
  // with the message the source surfaces already use.
  assert.throws(() => normalizePost({ id: 'nofile', data: post('nofile').data }), /has no filePath/);
});

test('normalizePost carries a project\'s own frontmatter and refuses a derived-field collision', () => {
  // The contract lets a consumer add frontmatter its templates read. Those
  // fields survive normalization; nothing about them is the engine's business.
  const extended = post('extended');
  extended.data.series = 'On seams';
  extended.data.readingMinutes = 7;
  const flat = normalizePost(extended);
  assert.equal(flat.series, 'On seams');
  assert.equal(flat.readingMinutes, 7);
  assert.equal(flat.id, 'extended', 'the derived identity is still the entry\'s');

  // What it may not add is one of the four names the engine derives from the
  // file. Frontmatter would be a second, disagreeing answer — `body` in
  // particular would replace the post's actual source — so each is refused by
  // name rather than resolved silently in either direction.
  for (const field of ['id', 'filePath', 'sourceFormat', 'body']) {
    const colliding = post('colliding');
    colliding.data[field] = 'from the frontmatter';
    assert.throws(
      () => normalizePost(colliding),
      new RegExp(`posts/colliding: frontmatter declares "${field}"`),
      `a frontmatter "${field}" should be refused`,
    );
  }
});

test('postSchema enforces the engine content invariants', () => {
  const schema = postSchema({ image: imageStub });
  // A minimal valid post: title/description non-blank, dates coerced, defaults filled.
  const ok = schema.parse({ title: 'T', description: 'D', pubDate: '2026-01-01' });
  assert.equal(ok.draft, false);
  assert.equal(ok.placeholder, false);
  assert.deepEqual(ok.tags, []);

  assert.throws(() => schema.parse({ title: '  ', description: 'D', pubDate: '2026-01-01' }), /title cannot be blank/);
  assert.throws(() => schema.parse({ title: 'T', description: '', pubDate: '2026-01-01' }), /description cannot be blank/);
  // heroAlt is required whenever heroImage is set.
  assert.throws(
    () => schema.parse({ title: 'T', description: 'D', pubDate: '2026-01-01', heroImage: { src: '/x.png' } }),
    /heroAlt is required/,
  );
});

// --- The site prefix (#27) ---------------------------------------------------
// `base` is the manifold counterpart of Astro's `base`: one optional setting,
// canonicalised one way, applied only where a URL is produced. Paths stay
// prefix-free. See "Site prefix" in docs/SPECS.md.

const SITE = 'https://docs.example.dev';

test('normalizeBase maps every accepted spelling to one canonical prefix', () => {
  const table = [
    [undefined, '/'],
    ['', '/'],
    ['/', '/'],
    ['/my-site', '/my-site'],
    ['/my-site/', '/my-site'],
    ['/my-site//', '/my-site'],
    ['/a/b', '/a/b'],
    ['/a/b/', '/a/b'],
    ['/kestrel/nested', '/kestrel/nested'],
    ['/My-Site', '/My-Site'],
    // Unreserved ASCII and the characters `encodeURIComponent` leaves literal.
    ['/a~b.c_d-e', '/a~b.c_d-e'],
    ['/a(b)', '/a(b)'],
    ['/a*b', '/a*b'],
    ["/a!b'", "/a!b'"],
    // An escape of a character the canonical spelling leaves literal is not a
    // percent-escape in the canonical form, so it is accepted (#35).
    ['/%41', '/A'],
    ['/k%2A', '/k*'],
    // A prefix equal to a catalog-looking path is allowed: catalog paths are
    // relative to the prefix and cannot collide with it.
    ['/posts', '/posts'],
  ];
  for (const [input, canonical] of table) {
    assert.equal(normalizeBase(input), canonical, JSON.stringify(input));
    // Canonical is a fixed point.
    assert.equal(normalizeBase(canonical), canonical, `${JSON.stringify(canonical)} is canonical`);
  }
});

test('normalizeBase refuses what a publication path refuses, naming the input', () => {
  const refusedTable = [
    ['my-site', /does not start with "\/"/],
    ['https://example.dev/my-site', /does not start with "\/"/],
    ['//', /protocol-relative/],
    ['//evil.example/x', /protocol-relative/],
    ['/my-site?x=1', /query or fragment/],
    ['/my-site#top', /query or fragment/],
    ['/my site', /whitespace/],
    ['/my%20site', /whitespace/],
    ['/my\u00a0site', /whitespace/],
    ['/my\u0085site', /whitespace/],
    ['/my\\site', /backslash/],
    ['/a//b', /empty segment/],
    ['/a/../b', /dot segment/],
    ['/a/%2e%2E', /dot segment/],
    ['/.', /dot segment/],
    ['/a%2Fb', /percent-encodes a separator/],
    ['/a%zz', /malformed percent-escape/],
    ['/a\uD800', /not well-formed Unicode/],
    [42, /not a string/],
    // Replacement-string sequences stay literal in the quoted input.
    ['/bad$& path/', /whitespace/],
    ["/bad$' path/", /whitespace/],
    ['/bad$$ path/', /whitespace/],
    ['/bad$` path/', /whitespace/],
  ];
  for (const [input, pattern] of refusedTable) {
    assert.throws(
      () => normalizeBase(input),
      (error) => {
        assert.match(error.message, pattern, JSON.stringify(input));
        assert.ok(error.message.startsWith(`base ${JSON.stringify(input)}`), `names the input: ${error.message}`);
        return true;
      },
    );
  }
});

// --- Percent-escaped prefixes (#35) -----------------------------------------
// Astro 7.4.1 cannot serve a prefix whose canonical form holds a percent-escape,
// so the engine refuses one. See "The site prefix" in docs/SPECS.md.

/** Inputs #27 accepted whose canonical form holds `%`, with that canonical form. */
const PERCENT_ESCAPED_BASES = [
  ['/a%25b', '/a%25b'],
  ['/café', '/caf%C3%A9'],
  ['/caf%C3%A9', '/caf%C3%A9'],
  ['/caf%c3%a9/', '/caf%C3%A9'],
  ['/a$b', '/a%24b'],
  ['/a%24b', '/a%24b'],
  ['/a&b', '/a%26b'],
  ['/a%26b', '/a%26b'],
  ['/ok/caf%C3%A9', '/ok/caf%C3%A9'],
  // Every other reserved character the canonical spelling escapes.
  ['/a+b', '/a%2Bb'],
  ['/a,b', '/a%2Cb'],
  ['/a;b', '/a%3Bb'],
  ['/a=b', '/a%3Db'],
  ['/a@b', '/a%40b'],
  ['/a:b', '/a%3Ab'],
  // Replacement-string sequences stay literal in the quoted input.
  ['/bad$&/', '/bad%24%26'],
  ["/bad$'/", "/bad%24'"],
];

/** Asserts the #35 refusal: names the input, the canonical escape, and the Astro limitation. */
const isPercentEscapeRefusal = (input, canonical) => (error) => {
  const { message } = error;
  assert.ok(message.startsWith(`base ${JSON.stringify(input)} `), `names the input: ${message}`);
  assert.ok(message.includes(`holds a percent-escape (canonical form ${JSON.stringify(canonical)})`), message);
  assert.ok(message.includes('Astro 7.4.1 cannot serve a prefix that holds a percent-escape'), message);
  assert.ok(message.includes('Spell the prefix in unescaped ASCII'), message);
  return true;
};

test('normalizeBase refuses a prefix whose canonical form holds a percent-escape', () => {
  for (const [input, canonical] of PERCENT_ESCAPED_BASES) {
    assert.throws(() => normalizeBase(input), isPercentEscapeRefusal(input, canonical), JSON.stringify(input));
  }
});

test('the percent-escape refusal follows every existing refusal, whose messages are unchanged', () => {
  // A malformed escape has no canonical form; it keeps its #27 message.
  assert.throws(() => normalizeBase('/a%b'), (error) => {
    assert.equal(error.message, 'base "/a%b": path "/a%b" has a malformed percent-escape');
    return true;
  });
  // An encoded refusal keeps its own message rather than the Astro one.
  for (const [input, pattern] of [['/my%20site', /whitespace/], ['/a%2Fb', /percent-encodes a separator/], ['/a/%2e%2E', /dot segment/]]) {
    assert.throws(() => normalizeBase(input), (error) => {
      assert.match(error.message, pattern);
      assert.doesNotMatch(error.message, /Astro/);
      return true;
    }, input);
  }
});

test('publication paths may still hold percent-escapes', () => {
  for (const [path, canonical] of [['/caf%c3%a9/', '/caf%C3%A9/'], ['/café', '/caf%C3%A9'], ['/a%25b/', '/a%25b/'], ['/a$b/', '/a%24b/']]) {
    assert.equal(normalizePublicationPath(path, SITE).path, canonical, path);
  }
  const catalog = buildDocumentCatalog(catalogInput({ base: '/kestrel', resolvePath: (d) => `/caf%C3%A9/${d.id}/` }));
  assert.equal(catalog.base, '/kestrel');
});

test('joinBase throws the percent-escape refusal; an unescaped prefix joins unchanged', () => {
  assert.throws(() => joinBase('/caf%C3%A9', '/x/'), isPercentEscapeRefusal('/caf%C3%A9', '/caf%C3%A9'));
  assert.throws(() => joinBase('/a$b', '/x/'), isPercentEscapeRefusal('/a$b', '/a%24b'));
  assert.equal(joinBase('/kestrel', '/x/'), '/kestrel/x/');
});

test('a percent-escaped base is one more problem in the catalog\'s single error', () => {
  for (const [input, canonical] of [['/caf%C3%A9/', '/caf%C3%A9'], ['/a$&b', '/a%24%26b']]) {
    assert.throws(
      () => buildDocumentCatalog(catalogInput({ base: input, resolvePath: (d) => (d.collection === 'guides' ? '/x/?q' : `/${d.id}/`) })),
      (error) => {
        assert.ok(error.message.includes(`- base ${JSON.stringify(input)} holds a percent-escape (canonical form ${JSON.stringify(canonical)})`), error.message);
        assert.match(error.message, /Astro 7\.4\.1 cannot serve/);
        // The other problem is still reported in the same error.
        assert.match(error.message, /carries a query or fragment/);
        return true;
      },
      input,
    );
  }
});

/** Every path the catalog admits in the existing path fixtures, plus generated ones. */
const admittedPaths = () => {
  const fixtures = [
    '/', '/a', '/a/', '/caf%c3%a9/', '/café', '/Manual/Ch-1/', '/naïve/', '/%41/', '/guides/start/',
    '/posts/hello/', '/posts/hello.md', '/llms.txt', '/downloads/starter.zip', '/a/b/', '/a/index.html',
  ];
  // A deterministic product over a small segment alphabet: depth 1..3, with and
  // without a trailing slash, including escapes the canonical spelling rewrites.
  const segments = ['x', 'Y', 'caf%C3%A9', 'a.b', 'v1_2-3', '%41'];
  const generated = [];
  for (const one of segments) {
    generated.push(`/${one}`, `/${one}/`);
    for (const two of segments) {
      generated.push(`/${one}/${two}`, `/${one}/${two}/`);
      for (const three of segments.slice(0, 3)) generated.push(`/${one}/${two}/${three}/`);
    }
  }
  return [...fixtures, ...generated].map((path) => normalizePublicationPath(path, SITE).path);
};

test('joinBase: the root prefix contributes nothing, for every admitted path', () => {
  const paths = admittedPaths();
  assert.ok(paths.length > 100, 'the property ranges over a non-trivial set');
  for (const path of paths) {
    assert.equal(joinBase('/', path), path, path);
    assert.equal(joinBase(undefined, path), path, path);
    assert.equal(joinBase('', path), path, path);
  }
});

test('joinBase is total over canonical prefixes and admitted paths, and stays on the site', () => {
  const prefixes = ['/my-site', '/a/b', '/a(b)', '/k*', '/posts'];
  for (const base of prefixes) {
    for (const path of admittedPaths()) {
      const joined = joinBase(base, path);
      assert.equal(joined, base + path, `${base} + ${path}`);
      // The joined href resolves to itself on the origin, under the prefix.
      const resolved = new URL(joined, SITE);
      assert.equal(resolved.origin, SITE);
      assert.equal(resolved.pathname, joined);
      assert.ok(resolved.pathname.startsWith(base + '/'), `${joined} is inside ${base}/`);
    }
  }
  assert.equal(joinBase('/my-site', '/posts/x/'), '/my-site/posts/x/');
  assert.equal(joinBase('/my-site', '/'), '/my-site/');
  // Any accepted prefix spelling is normalised first.
  assert.equal(joinBase('/my-site/', '/posts/x/'), '/my-site/posts/x/');
  assert.equal(joinBase('/my-site//', '/'), '/my-site/');
  // A template may link to a fragment on a page.
  assert.equal(joinBase('/my-site', '/guides/x/#install'), '/my-site/guides/x/#install');
});

test('joinBase refuses a path that is not site-root-relative, and a refused prefix', () => {
  for (const path of ['posts/x/', '', '//evil.example/x', 'https://evil.example/']) {
    assert.throws(() => joinBase('/my-site', path), /not site-root-relative/, JSON.stringify(path));
  }
  // A browser reads a backslash as "/" and drops tabs and newlines, so each of
  // these would resolve off the site at the root prefix.
  for (const path of ['/\\evil.example/x', '/\t/evil.example', '/\n/evil.example', '/a b/', '/a\u0085/']) {
    assert.throws(() => joinBase('/', path), /whitespace, a control character, or a backslash/, JSON.stringify(path));
  }
  assert.throws(() => joinBase('/my site', '/x/'), /base "\/my site"/);
});

/** A small catalog that exercises every node kind: two collections, a source, both resource kinds. */
const catalogInput = (over = {}) => {
  const doc = (collection, id) =>
    normalizeDocument(collection, {
      id,
      filePath: `src/content/${collection}/${id}.md`,
      body: `# ${id}\n`,
      data: { title: id, description: `about ${id}`, draft: false },
    });
  return {
    site: SITE,
    collections: [
      { collection: 'guides', documents: [doc('guides', 'start')] },
      { collection: 'manual', documents: [doc('manual', 'one')] },
    ],
    resolvePath: (d) => `/${d.collection}/${d.id}/`,
    resolveSource: (d) => (d.collection === 'guides' ? { path: `/guides/${d.id}.md`, body: d.body } : undefined),
    resources: [
      { kind: 'local', id: 'zip', path: '/downloads/a.zip', mediaType: 'application/zip' },
      { kind: 'external', id: 'spec', url: 'https://spec.example.org/', mediaType: 'text/html' },
    ],
    resolveResources: (d) => (d.collection === 'manual' ? ['zip', 'spec'] : []),
    ...over,
  };
};

test('a catalog built with no base is the 0.2.2 catalog plus base "/"', () => {
  const c = buildDocumentCatalog(catalogInput());
  assert.deepEqual(Object.keys(c), ['origin', 'base', 'collections', 'resources']);
  assert.equal(c.base, '/');
  const { base, ...today } = c;
  // The 0.2.2 shape, spelled out: origin, then prefix-free paths everywhere.
  assert.deepEqual(JSON.parse(JSON.stringify(today)), {
    origin: SITE,
    collections: [
      {
        collection: 'guides',
        documents: [
          {
            document: { collection: 'guides', id: 'start', filePath: 'src/content/guides/start.md', sourceFormat: '.md', body: '# start\n', title: 'start', description: 'about start', draft: false },
            path: '/guides/start/',
            source: { path: '/guides/start.md', body: '# start\n' },
            resources: [],
          },
        ],
      },
      {
        collection: 'manual',
        documents: [
          {
            document: { collection: 'manual', id: 'one', filePath: 'src/content/manual/one.md', sourceFormat: '.md', body: '# one\n', title: 'one', description: 'about one', draft: false },
            path: '/manual/one/',
            resources: [
              { kind: 'local', id: 'zip', path: '/downloads/a.zip', mediaType: 'application/zip' },
              { kind: 'external', id: 'spec', url: 'https://spec.example.org/', mediaType: 'text/html' },
            ],
          },
        ],
      },
    ],
    resources: [
      { kind: 'local', id: 'zip', path: '/downloads/a.zip', mediaType: 'application/zip' },
      { kind: 'external', id: 'spec', url: 'https://spec.example.org/', mediaType: 'text/html' },
    ],
  });
  // An explicit root, in any spelling, is the same catalog.
  for (const root of ['/', '']) assert.deepEqual(buildDocumentCatalog(catalogInput({ base: root })), c);
});

test('a prefixed catalog differs only in base: its paths stay prefix-free', () => {
  const root = buildDocumentCatalog(catalogInput());
  for (const spelling of ['/my-site', '/my-site/', '/my-site//']) {
    const prefixed = buildDocumentCatalog(catalogInput({ base: spelling }));
    assert.deepEqual(prefixed, { ...root, base: '/my-site' }, spelling);
    assert.ok(Object.isFrozen(prefixed));
  }
});

test('a refused base is one more problem in the catalog\'s single error', () => {
  assert.throws(
    () =>
      buildDocumentCatalog(
        catalogInput({ base: '/my site/', resolvePath: (d) => (d.collection === 'guides' ? '/x/?q' : `/${d.id}/`) }),
      ),
    (error) => {
      assert.match(error.message, /refused \(2\)/);
      assert.match(error.message, /base "\/my site\/": path "\/my site" contains whitespace/);
      assert.match(error.message, /guides\/start: path "\/x\/\?q" carries a query or fragment/);
      return true;
    },
  );
});

test('a refused base containing dollar sequences is quoted verbatim in the catalog error', () => {
  for (const base of ['/bad$& path/', "/bad$' path/", '/bad$$ path/']) {
    assert.throws(
      () => buildDocumentCatalog(catalogInput({ base })),
      (error) => error.message.includes(`- base ${JSON.stringify(base)}: path `),
      base,
    );
  }
});

test('site is still a bare origin; a path in it points at base', () => {
  for (const site of ['https://example.dev/my-site', 'https://example.dev/my-site/']) {
    for (const build of [
      () => normalizePublicationPath('/a/', site),
      () => buildDocumentCatalog(catalogInput({ site })),
    ]) {
      assert.throws(build, (error) => {
        assert.match(error.message, /is not a bare origin/);
        assert.match(error.message, /`base`/);
        assert.doesNotMatch(error.message, /subpath hosting|deferred|not supported/);
        return true;
      });
    }
  }
});
