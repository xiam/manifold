import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { advisory, fixtureCompleteness, peerMismatch } from '../lib/consumer-pins.mjs';
import { reduceManifest } from '../lib/packed-consumer.mjs';
import { checkStandaloneGraph } from '../lib/pnpm-lock.mjs';
import { consumerPins, consumerPinsFrom, obligationsFrom, render } from '../required-consumer-pins.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const readJson = async (path) => JSON.parse(await readFile(join(REPO_ROOT, path), 'utf8'));

function peerFixture(astro, constraint, optional) {
  const engine = { name: '@maquinista-dev/manifold', version: '9.9.9', peerDependencies: { astro } };
  const lockfile = {
    importers: {
      'packages/engine': { devDependencies: { astro: { specifier: astro, version: `${astro}(yaml@2.9.0)` } } },
    },
    packages: {
      [`astro@${astro}`]: {
        peerDependencies: { '@astrojs/markdown-remark': constraint },
        peerDependenciesMeta: { '@astrojs/markdown-remark': { optional } },
      },
    },
    snapshots: { [`astro@${astro}(yaml@2.9.0)`]: {} },
  };
  return { engine, lockfile };
}

for (const [astro, constraint, optional] of [['7.2.0', '7.2.2', false], ['7.3.2', '^7.3.0', true]]) {
  test(`obligations reflect astro@${astro}'s selected metadata`, () => {
    const { engine, lockfile } = peerFixture(astro, constraint, optional);
    assert.deepEqual(obligationsFrom(lockfile, engine), [
      { package: '@astrojs/markdown-remark', constraint, declaredBy: `astro@${astro}`, optional },
    ]);
  });
}

test('obligations fail when the selected peer moves or the snapshot is missing', () => {
  const { engine, lockfile } = peerFixture('7.3.2', '^7.3.0', true);
  assert.throws(() => obligationsFrom({ ...lockfile, snapshots: {} }, engine), /has no package metadata or snapshot/);
  assert.throws(() => obligationsFrom(lockfile, { peerDependencies: { astro: '7.2.0' } }), /does not select manifold's exact peer astro@7.2.0/);
});

test('the generated artifact records the exact resolver and agrees with the strict fixture', async () => {
  const pins = await consumerPinsFrom(REPO_ROOT);
  const strict = await readJson('examples/strict-consumer/package.json');
  const root = await readJson('package.json');
  assert.equal(await readFile(join(REPO_ROOT, 'packages/engine/consumer-pins.json'), 'utf8'), render(pins));
  assert.equal(pins.resolver, root.packageManager);
  assert.equal(strict.packageManager, root.packageManager);
  assert.equal(pins.recipes.check['@astrojs/check'], root.devDependencies['@astrojs/check']);
  assert.equal(pins.recipes.check.typescript, root.devDependencies.typescript);
  const projectSite = await readJson('examples/project-site/package.json');
  assert.equal(pins.recipes.math.katex, projectSite.dependencies.katex);
  assert.equal(pins.recipes.math['rehype-katex'], projectSite.dependencies['rehype-katex']);
  assert.deepEqual(fixtureCompleteness(strict, pins), []);
  const { engine, lockfile } = peerFixture('7.3.2', '^7.3.0', true);
  for (const bad of [undefined, 'pnpm@12', 'pnpm@^12.28.0', 'npm@10.9.7']) {
    assert.throws(() => consumerPins({ lockfile, engine, root: { packageManager: bad }, fixture: strict }), /exact "pnpm@x\.y\.z"/);
  }
});

test('the strict fixture refuses missing, ranged and conflicting pins', async () => {
  const strict = await readJson('examples/strict-consumer/package.json');
  const pins = await consumerPinsFrom(REPO_ROOT);
  delete strict.dependencies['@astrojs/markdown-remark'];
  assert.match(fixtureCompleteness(strict, pins)[0], /does not pin @astrojs\/markdown-remark .* optional.* declared by astro@7\.4\.1/);
  strict.dependencies['@astrojs/markdown-remark'] = '^7.3.0';
  assert.match(fixtureCompleteness(strict, pins)[0], /a range/);
  strict.dependencies['@astrojs/markdown-remark'] = '7.2.2';
  assert.match(fixtureCompleteness(strict, pins)[0], /outside.*\^7\.3\.0/);
  assert.ok(advisory(strict, pins).some(({ level }) => level === 'conflict'));
});

test('lock-only manifest retains the exact tooling pin and discards scripts', () => {
  assert.deepEqual(reduceManifest({
    name: 'consumer',
    packageManager: 'pnpm@12.28.0',
    dependencies: { astro: '7.4.1' },
    scripts: { build: 'astro build' },
  }), { name: 'consumer', dependencies: { astro: '7.4.1' }, packageManager: 'pnpm@12.28.0' });
});

test('peer mismatch diagnostic binds package, installed version, constraint and dependent', () => {
  const output = `[ERR_PNPM_PEER_DEP_ISSUES] Unmet peer dependencies

✕ unmet peer @mdx-js/mdx
  Installed: 3.1.0
  Wanted:
    3.1.1:
      @maquinista-dev/manifold@0.4.0
`;
  assert.ok(peerMismatch(output, '@mdx-js/mdx', '3.1.0', '3.1.1', '@maquinista-dev/manifold'));
  assert.ok(!peerMismatch(output, '@mdx-js/mdx', '3.1.1', '3.1.0', '@maquinista-dev/manifold'));
  assert.ok(!peerMismatch(output, '@mdx-js/mdx', '3.1.0', '3.1.1', 'some-other-dependent'));
});

test('graph validation distinguishes nested versions, invalid peers and missing snapshots', () => {
  const manifest = { dependencies: { astro: '1.0.0', mdx: '2.0.0' } };
  const lock = {
    importers: {
      '.': {
        dependencies: {
          astro: { specifier: '1.0.0', version: '1.0.0(mdx@1.0.0)' },
          mdx: { specifier: '2.0.0', version: '2.0.0' },
        },
      },
    },
    packages: { 'astro@1.0.0': { peerDependencies: { mdx: '^1.0.0' } }, 'mdx@1.0.0': {}, 'mdx@2.0.0': {} },
    snapshots: {
      'astro@1.0.0(mdx@1.0.0)': { dependencies: { mdx: '1.0.0' } }, 'mdx@1.0.0': {}, 'mdx@2.0.0': {},
    },
  };
  const valid = checkStandaloneGraph(lock, manifest);
  assert.ok(valid.ok);
  assert.deepEqual(valid.nested, [{ package: 'mdx', versions: ['1.0.0', '2.0.0'] }]);
  const astro = lock.snapshots['astro@1.0.0(mdx@1.0.0)'];
  astro.dependencies.mdx = '2.0.0';
  assert.deepEqual(checkStandaloneGraph(lock, manifest).invalid, [
    { from: 'astro@1.0.0(mdx@1.0.0)', package: 'mdx', range: '^1.0.0', actual: '2.0.0' },
  ]);
  delete lock.snapshots['mdx@2.0.0'];
  assert.ok(checkStandaloneGraph(lock, manifest).missing.some((problem) => problem.includes('missing snapshot mdx@2.0.0')));
});
