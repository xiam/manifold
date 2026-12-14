/**
 * Focused tests for the packed-consumer proof: the
 * repository wiring that keeps examples/project-site external, the runner's
 * refusal rules, and the variant-comparison rule. None of these installs or
 * builds anything; `node scripts/check-project-site.mjs` does that.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { readPnpmLock } from '../lib/pnpm-lock.mjs';

import { authoredRegions, comparableLinkTargets, compareVariantBuilds, headMetadata, linkTargets, visibleText } from '../lib/compare-builds.mjs';
import {
  assertOutsideRepository,
  baseEnv,
  consumerEnv,
  ISOLATED_NPMRC,
  lockedArtifact,
  rewriteManifest,
  validateBoundManifest,
} from '../lib/packed-consumer.mjs';

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const FIXTURE = join(REPO_ROOT, 'examples', 'project-site');
const readJson = async (...parts) => JSON.parse(await readFile(join(REPO_ROOT, ...parts), 'utf8'));

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const rel = relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/');
    if (/^(node_modules|dist|\.astro|figures\/\.bin)\//.test(rel)) continue;
    out.push(rel);
  }
  return out.sort();
}

// --- The workspace disposition (N6): the fixture is never a workspace -------

test('the workspace contains exactly manifold and Tidepool', async () => {
  const config = parse(await readFile(join(REPO_ROOT, 'pnpm-workspace.yaml'), 'utf8'));
  assert.deepEqual(config.packages, ['packages/engine', 'examples/tidepool']);
  const cwd = REPO_ROOT;
  const projects = JSON.parse(execFileSync('pnpm', ['list', '--recursive', '--depth=-1', '--json'], { cwd, encoding: 'utf8' }));
  assert.deepEqual(projects.map(({ name }) => name).sort(), ['@example/tidepool', '@maquinista-dev/manifold', 'manifold']);
  const lock = await readPnpmLock(REPO_ROOT);
  assert.deepEqual(Object.keys(lock.importers).sort(), ['.', 'examples/tidepool', 'packages/engine']);
});

test('all maintained install entrypoints use isolated strict configuration', async () => {
  const expected = {
    strictPeerDependencies: true,
    autoInstallPeers: false,
    resolvePeersFromWorkspaceRoot: false,
    engineStrict: true,
    enablePrePostScripts: true,
    nodeLinker: 'isolated',
    hoist: false,
    strictDepBuilds: true,
    allowBuilds: {},
  };
  for (const dir of ['.', 'examples/project-site', 'examples/strict-consumer']) {
    const { packages, ...settings } = parse(await readFile(join(REPO_ROOT, dir, 'pnpm-workspace.yaml'), 'utf8'));
    assert.deepEqual(settings, expected, dir);
    if (dir !== '.') assert.equal(packages, undefined);
  }
});

// --- The fixture's manifest ----------------------------------------------------

test('the fixture pins manifold at exactly the package version (lockstep)', async () => {
  const [engine, fixture] = await Promise.all([readJson('packages', 'engine', 'package.json'), readJson('examples', 'project-site', 'package.json')]);
  assert.equal(fixture.dependencies[engine.name], engine.version);
  // and so the runner accepts it as is
  const rewritten = rewriteManifest(fixture, { name: engine.name, version: engine.version, tarball: '/t/m.tgz' });
  assert.equal(rewritten.dependencies[engine.name], 'file:/t/m.tgz');
});

test('the fixture pins every dependency exactly and the peers manifold declares', async () => {
  const [engine, fixture] = await Promise.all([readJson('packages', 'engine', 'package.json'), readJson('examples', 'project-site', 'package.json')]);
  for (const [name, range] of Object.entries({ ...fixture.dependencies, ...fixture.devDependencies })) {
    assert.match(range, /^\d+\.\d+\.\d+$/, `${name}@${range} is not an exact pin`);
  }
  for (const [peer, version] of Object.entries(engine.peerDependencies)) {
    assert.equal(fixture.dependencies[peer], version, `peer ${peer} must be pinned at ${version}`);
  }
  assert.equal(fixture.workspaces, undefined);
});

// --- The fixture's shape -------------------------------------------------------

test('every packaged theme implements the same five components and is wired in examples/project-site', async () => {
  const themesRoot = join(REPO_ROOT, 'packages', 'engine', 'themes');
  const themes = (await readdir(themesRoot, { withFileTypes: true })).filter((e) => e.isDirectory());
  assert.ok(themes.length >= 2, 'two packaged themes at least');
  for (const theme of themes) {
    const files = await readdir(join(themesRoot, theme.name));
    for (const component of ['Landing.astro', 'DocumentLayout.astro', 'Note.astro', 'Diagram.astro', 'Figure.astro']) {
      assert.ok(files.includes(component), `${theme.name} lacks ${component}`);
    }
    const entry = await readFile(join(FIXTURE, 'src', `manifold.${theme.name}.ts`), 'utf8');
    for (const component of ['Landing.astro', 'DocumentLayout.astro', 'Note.astro', 'Diagram.astro', 'Figure.astro']) {
      assert.ok(
        entry.includes(`@maquinista-dev/manifold/themes/${theme.name}/${component}`),
        `src/manifold.${theme.name}.ts does not import packaged ${component}`,
      );
    }
  }
  assert.equal(existsSync(join(FIXTURE, 'src', 'variants')), false, 'fixture must not duplicate packaged themes under src/variants');
  assert.equal(existsSync(join(FIXTURE, 'scripts')), false, 'fixture must not duplicate packaged verifier/figure scripts under scripts/');
});

// A content file may import one thing: a local image file, which is an asset
// handed to <Figure src={…}>, not code. It never imports a
// component, a layout or a module, and never exports.
const IMAGE_IMPORT = /^import [A-Za-z_$][\w$]* from '(\.{1,2}\/[^']+\.(?:png|jpe?g|webp|avif|gif|svg))';$/;

test('content files import nothing but local image files, so content never names a template', async () => {
  const base = join(FIXTURE, 'src', 'content');
  for (const rel of (await walk(base)).filter((f) => /\.mdx?$/.test(f))) {
    const text = await readFile(join(base, rel), 'utf8');
    for (const line of text.match(/^[ \t]*(?:import|export)\s.*$/gm) ?? []) {
      const image = IMAGE_IMPORT.exec(line.trim());
      assert.ok(image, `src/content/${rel} imports or exports code: ${line}`);
      const target = resolve(join(base, rel, '..'), image[1]);
      assert.ok(target.startsWith(base + sep), `src/content/${rel} imports ${image[1]}, outside src/content`);
      assert.ok(existsSync(target), `src/content/${rel} imports ${image[1]}, which does not exist`);
    }
  }
});

test('no fixture file reaches outside the fixture by relative path', async () => {
  const specifiers = /\b(?:from|import)\s*\(?\s*['"](\.[^'"]*)['"]/g;
  for (const rel of (await walk(FIXTURE)).filter((f) => /\.(m?[jt]s|astro)$/.test(f))) {
    const text = await readFile(join(FIXTURE, rel), 'utf8');
    for (const [, specifier] of text.matchAll(specifiers)) {
      const target = resolve(join(FIXTURE, rel, '..'), specifier);
      assert.ok(target.startsWith(FIXTURE + sep), `${rel} imports ${specifier}, outside the fixture`);
    }
  }
});

test('the fixture README file table lists exactly the files in the fixture', async () => {
  const readme = await readFile(join(FIXTURE, 'README.md'), 'utf8');
  const section = /^## Every file, and who owns it\n([\s\S]*?)^## /m.exec(readme)?.[1];
  assert.ok(section, 'README.md has no "Every file, and who owns it" section');
  const listed = [...section.matchAll(/^\| `([^`]+)` \|/gm)].map((m) => m[1]).sort();
  // A row ending in "/" stands for a vendored third-party tree (#34: the Typst
  // packages), every file below it; each such row must cover at least one file.
  const trees = listed.filter((entry) => entry.endsWith('/'));
  const files = await walk(FIXTURE);
  for (const tree of trees) assert.ok(files.some((f) => f.startsWith(tree)), `README.md lists ${tree}, which holds no file`);
  assert.deepEqual(
    listed.filter((entry) => !entry.endsWith('/')),
    files.filter((f) => !trees.some((tree) => f.startsWith(tree))),
  );
});

// --- Runner rules ----------------------------------------------------------------

const ARTIFACT = { name: '@maquinista-dev/manifold', version: '0.2.0', tarball: '/w/m.tgz' };

test('rewriteManifest refuses every manifest that would not prove the packed version', () => {
  const cases = [
    [{ dependencies: {} }, /does not declare/],
    [{ dependencies: { '@maquinista-dev/manifold': '^0.2.0' } }, /pins .*\^0\.2\.0 but the packed artifact is 0\.2\.0/],
    [{ dependencies: { '@maquinista-dev/manifold': '0.1.1' } }, /packed artifact is 0\.2\.0/],
    [{ dependencies: { '@maquinista-dev/manifold': '0.2.0' }, devDependencies: { '@maquinista-dev/manifold': '0.2.0' } }, /devDependencies/],
    [{ dependencies: { '@maquinista-dev/manifold': '0.2.0' }, workspaces: ['a'] }, /workspaces/],
  ];
  for (const [manifest, error] of cases) assert.throws(() => rewriteManifest(manifest, ARTIFACT), error, JSON.stringify(manifest));
  const ok = rewriteManifest({ name: 'c', dependencies: { astro: '7.3.2', '@maquinista-dev/manifold': '0.2.0' } }, ARTIFACT);
  assert.deepEqual(ok.dependencies, { astro: '7.3.2', '@maquinista-dev/manifold': 'file:/w/m.tgz' });
});

test('validateBoundManifest and lockedArtifact enforce intact relative file: locators and resolution.tarball path binding', async () => {
  const work = await mkdtemp(join(tmpdir(), 'manifold-bound-unit-'));
  try {
    const relDir = join(work, 'releases');
    const altDir = join(work, 'alt-releases');
    const consumer = join(work, 'nested', 'deep', 'site');
    await mkdir(relDir, { recursive: true });
    await mkdir(altDir, { recursive: true });
    await mkdir(consumer, { recursive: true });
    const tarA = join(relDir, 'maquinista-dev-manifold-0.4.0.tgz');
    const tarB = join(altDir, 'maquinista-dev-manifold-0.4.0.tgz');
    await writeFile(tarA, 'identical-archive-bytes');
    await writeFile(tarB, 'identical-archive-bytes');

    const artifactA = { name: '@maquinista-dev/manifold', version: '0.4.0', tarball: tarA, integrity: 'sha512-TEST' };
    assert.throws(() => validateBoundManifest({ dependencies: { '@maquinista-dev/manifold': '0.4.0' } }, artifactA), /file: archive locator/);
    assert.equal(
      validateBoundManifest({ dependencies: { '@maquinista-dev/manifold': 'file:../../../releases/maquinista-dev-manifold-0.4.0.tgz' } }, artifactA),
      'file:../../../releases/maquinista-dev-manifold-0.4.0.tgz',
    );

    const specA = 'file:../../../releases/maquinista-dev-manifold-0.4.0.tgz';
    const specB = 'file:../../../alt-releases/maquinista-dev-manifold-0.4.0.tgz';
    const genuineLock = {
      importers: { '.': { dependencies: { '@maquinista-dev/manifold': { specifier: specA, version: specA } } } },
      packages: {
        [`@maquinista-dev/manifold@${specA}`]: {
          version: '0.4.0',
          resolution: { tarball: specA, integrity: 'sha512-TEST' },
        },
      },
      snapshots: { [`@maquinista-dev/manifold@${specA}`]: {} },
    };
    assert.equal(lockedArtifact(consumer, artifactA, genuineLock, { expectedSpecifier: specA }), specA);

    // Same relative specifier & SHA-512 integrity, but resolution.tarball points at byte-identical copy B -> refused.
    const swappedTarballLock = structuredClone(genuineLock);
    swappedTarballLock.packages[`@maquinista-dev/manifold@${specA}`].resolution.tarball = specB;
    assert.throws(
      () => lockedArtifact(consumer, artifactA, swappedTarballLock, { expectedSpecifier: specA }),
      /lockfile does not identify the verified manifold tarball/,
    );

    // Manifest specifier pointing at copy B -> refused.
    assert.throws(
      () => lockedArtifact(consumer, artifactA, genuineLock, { expectedSpecifier: specB }),
      /resolves outside the verified archive/,
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

test('consumerEnv drops lifecycle state, resolver overrides and repository PATH entries', () => {
  const env = consumerEnv(
    {
      PATH: ['/repo/node_modules/.bin', '/repo/packages/engine/node_modules/.bin', '/usr/bin', '/repository-sibling/bin'].join(':'),
      HOME: '/home/x',
      PNPM_HOME: '/repo/pnpm',
      PNPM_CONFIG_STORE_DIR: '/repo/store',
      NODE_PATH: '/repo/node_modules',
      NODE_OPTIONS: '--preserve-symlinks',
      INIT_CWD: '/repo',
      npm_config_prefix: '/repo',
      npm_config_local_prefix: '/repo',
      npm_config_workspace: 'x',
      npm_package_name: 'manifold',
      npm_lifecycle_event: 'check:project-site',
      npm_config_registry: 'https://registry.npmjs.org/',
      npm_config_userconfig: '/home/x/.npmrc',
      npm_config_cache: '/home/x/.npm',
    },
    '/repo',
  );
  assert.deepEqual(env, {
    PATH: '/usr/bin:/repository-sibling/bin',
    HOME: '/home/x',
  });
});

test('baseEnv selects a site prefix through the variable the consumer names, and nothing without one', () => {
  assert.deepEqual(baseEnv(undefined), {});
  assert.deepEqual(baseEnv({ variable: 'PROJECT_SITE_BASE', value: '/kestrel' }), { PROJECT_SITE_BASE: '/kestrel' });
  assert.deepEqual(baseEnv({ variable: 'PROJECT_SITE_BASE', value: '/' }), { PROJECT_SITE_BASE: '/' });
  assert.throws(() => baseEnv({ variable: 'NOT A NAME', value: '/kestrel' }), /environment variable name/);
  assert.throws(() => baseEnv({ variable: 'PROJECT_SITE_BASE', value: 'kestrel' }), /starts with "\/"/);
  assert.throws(() => baseEnv({ variable: 'PROJECT_SITE_BASE' }), /starts with "\/"/);
});

test('assertOutsideRepository refuses any directory from which the repository is reachable', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'packed-consumer-test-'));
  try {
    await mkdir(join(scratch, 'parent', 'node_modules'), { recursive: true });
    await mkdir(join(scratch, 'workspace'));
    await writeFile(join(scratch, 'workspace', 'pnpm-workspace.yaml'), '');
    const refused = [
      [join(REPO_ROOT, 'examples', 'x'), /overlaps the repository/],
      [REPO_ROOT, /overlaps the repository/],
      [resolve(REPO_ROOT, '..'), /overlaps the repository/],
      [join(scratch, 'parent', 'consumer'), /node_modules in its ancestor/],
      [join(scratch, 'workspace', 'consumer'), /a pnpm workspace in its ancestor/],
    ];
    for (const [dir, error] of refused) assert.throws(() => assertOutsideRepository(dir, REPO_ROOT), error, dir);
    assert.doesNotThrow(() => assertOutsideRepository(join(scratch, 'clean', 'consumer'), REPO_ROOT));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test('the isolated .npmrc routes only the manifold scope to loopback', () => {
  assert.match(ISOLATED_NPMRC, /^@maquinista-dev:registry=http:\/\/127\.0\.0\.1:9\/$/m);
  assert.doesNotMatch(ISOLATED_NPMRC, /_authToken|_auth\b|password/);
});

// --- The variant comparison rule -----------------------------------------------

const page = ({ title = 'Guide — Site', canonical = 'https://s.example/g/', heading = 'install', href = '/g/', body = 'harbor', prose = '<p>Run it &amp; check.</p>' } = {}) =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><meta name="description" content="d">` +
  `<link rel="canonical" href="${canonical}"><meta property="og:url" content="${canonical}">` +
  `<script type="application/ld+json">{"@type":"TechArticle"}</script><link rel="stylesheet" href="/_astro/x.css"></head>` +
  `<body class="${body}"><article data-authored-content><h2 id="${heading}">Install</h2>${prose}${note(body)}</article><a href="${href}">x</a></body></html>`;

// The two variants render the same Note with different markup but the same words.
const note = (variant) =>
  variant === 'harbor'
    ? '<aside class="hb"><strong>Times are local</strong><p>Kestrel reads local time.</p></aside>'
    : '<aside class="lg"><p><em>Times are local</em> Kestrel reads local time.</p></aside>';

const buildOf = (entries) => new Map(Object.entries(entries).map(([p, s]) => [p, Buffer.from(s)]));
const harbor = () => buildOf({ 'g/index.html': page(), 'llms.txt': 'L', 'downloads/a.toml': 'T', '_astro/h.css': 'body{color:navy}' });
const ledger = () => buildOf({ 'g/index.html': page({ body: 'ledger' }), 'llms.txt': 'L', 'downloads/a.toml': 'T', '_astro/l.css': 'body{color:sienna}' });

test('compareVariantBuilds accepts builds that agree on content and differ in design', () => {
  assert.deepEqual(compareVariantBuilds(harbor(), ledger()), []);
});

test('compareVariantBuilds ignores non-heading chrome fragment links while preserving authored and heading fragment parity', () => {
  const withChromeAnchor = ledger();
  withChromeAnchor.set(
    'g/index.html',
    Buffer.from(page({ body: 'ledger' }).replace('</body>', '<a href="#lg-index">Index</a><nav id="lg-index"></nav></body>')),
  );
  assert.deepEqual(compareVariantBuilds(harbor(), withChromeAnchor), []);

  // A chrome link to a rendered heading id (#install) still participates in parity.
  const withExtraHeadingToc = ledger();
  withExtraHeadingToc.set('g/index.html', Buffer.from(page({ body: 'ledger' }).replace('</body>', '<a href="#install">Install</a></body>')));
  const tocFindings = compareVariantBuilds(harbor(), withExtraHeadingToc);
  assert.ok(tocFindings.some((f) => /link targets differ/.test(f)), JSON.stringify(tocFindings));

  // An authored footnote fragment (#user-content-fn-1) inside data-authored-content participates in parity.
  const aFn = buildOf({
    'g/index.html': page({ prose: '<p>See note<a href="#user-content-fn-1">1</a>.</p>' }),
    'llms.txt': 'L',
    'downloads/a.toml': 'T',
    '_astro/h.css': 'body{color:navy}',
  });
  const bFn = buildOf({
    'g/index.html': page({ body: 'ledger', prose: '<p>See note<a href="#user-content-fn-2">1</a>.</p>' }),
    'llms.txt': 'L',
    'downloads/a.toml': 'T',
    '_astro/l.css': 'body{color:sienna}',
  });
  const fnFindings = compareVariantBuilds(aFn, bFn);
  assert.ok(fnFindings.some((f) => /link targets differ/.test(f)), JSON.stringify(fnFindings));
  assert.deepEqual(
    comparableLinkTargets('<article data-authored-content><h2 id="s">S</h2><a href="#user-content-fn-1">1</a></article><a href="#s">S</a><a href="#lg-index">Index</a>'),
    ['#s', '#user-content-fn-1'],
  );
});

test('compareVariantBuilds reports each way two variants can disagree or fail to differ', () => {
  const cases = [
    ['a page only one variant emits', (b) => b.set('extra/index.html', Buffer.from(page())), /extra\/index\.html: emitted by b but not by a/],
    ['a machine surface with different bytes', (b) => b.set('llms.txt', Buffer.from('L2')), /llms\.txt: machine surface differs/],
    ['a download with different bytes', (b) => b.set('downloads/a.toml', Buffer.from('T2')), /downloads\/a\.toml: machine surface differs/],
    ['different head metadata', (b) => b.set('g/index.html', Buffer.from(page({ body: 'ledger', title: 'Other — Site' }))), /<head> metadata differs/],
    ['a different canonical', (b) => b.set('g/index.html', Buffer.from(page({ body: 'ledger', canonical: 'https://s.example/h/' }))), /<head> metadata differs/],
    ['different heading ids', (b) => b.set('g/index.html', Buffer.from(page({ body: 'ledger', heading: 'setup' }))), /heading ids differ/],
    ['different link targets', (b) => b.set('g/index.html', Buffer.from(page({ body: 'ledger', href: '/h/' }))), /link targets differ/],
    ['identical HTML', (b) => b.set('g/index.html', Buffer.from(page())), /HTML is identical/],
    ['reworded prose, same ids and links', (b) => b.set('g/index.html', Buffer.from(page({ body: 'ledger', prose: '<p>Run it twice.</p>' }))), /authored content differs/],
    ['dropped prose', (b) => b.set('g/index.html', Buffer.from(page({ body: 'ledger', prose: '' }))), /authored content differs/],
    [
      'a component that renders other words',
      (b) => b.set('g/index.html', Buffer.from(page({ body: 'ledger' }).replace('Kestrel reads local time.', 'Kestrel deletes the newest snapshot first.'))),
      /authored content differs/,
    ],
    [
      'an authored region missing from one build',
      (b) => b.set('g/index.html', Buffer.from(page({ body: 'ledger' }).replace(/<\/?article[^>]*>/g, ''))),
      /expected one authored-content region in each build, found 1 in a and 0 in b/,
    ],
    ['identical CSS', (b) => (b.delete('_astro/l.css'), b.set('_astro/h.css', Buffer.from('body{color:navy}'))), /stylesheets are identical/],
    ['no stylesheet', (b) => b.delete('_astro/l.css'), /emitted no stylesheet/],
  ];
  for (const [label, mutate, expected] of cases) {
    const b = ledger();
    mutate(b);
    const findings = compareVariantBuilds(harbor(), b);
    assert.ok(findings.some((f) => expected.test(f)), `${label}: ${JSON.stringify(findings)}`);
  }
});

test('visibleText reads markup as words, so markup may differ and words may not', () => {
  assert.equal(visibleText('<p>Run it &amp; <em>check</em>.</p>\n<p>machine&#39;s &#x41;</p>'), "Run it & check . machine's A");
  assert.equal(visibleText(authoredRegions(page())[0]), visibleText(authoredRegions(page({ body: 'ledger' }))[0]));
  assert.equal(authoredRegions('<article class="x">a</article>').length, 0);
});

test('headMetadata and linkTargets read the tags the comparison depends on', () => {
  assert.deepEqual(headMetadata(page()), [
    '<title>Guide — Site</title>',
    '<meta name="description" content="d">',
    '<link rel="canonical" href="https://s.example/g/">',
    '<meta property="og:url" content="https://s.example/g/">',
    '<script type="application/ld+json">{"@type":"TechArticle"}</script>',
  ]);
  assert.deepEqual(linkTargets('<a href="/b/">1</a><a class="x" href="/a/">2</a><a href="/b/">3</a>'), ['/a/', '/b/']);
});
