import assert from 'node:assert/strict';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { makeWorkRoot, runConsumerSteps } from '../lib/packed-consumer.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const install = ['install', '--no-frozen-lockfile'];
const frozen = ['install', '--frozen-lockfile', '--lockfile-only'];
const { packageManager } = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'));
const json = (dir, name, value) => writeFile(join(dir, name), JSON.stringify({ packageManager, ...value }));
const run = async (dir, args) => {
  const { steps } = await runConsumerSteps(dir, [{ name: args[0], command: ['pnpm', ...args] }], { repoRoot });
  return steps[0];
};
const standalone = (dir) => cp(join(repoRoot, 'examples/project-site/pnpm-workspace.yaml'), join(dir, 'pnpm-workspace.yaml'));

test('frozen install rejects stale workspace pins and workspace: refuses registry fallback', async (t) => {
  const dir = await makeWorkRoot('manifold-pnpm-workspace-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const paths = ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'packages/engine/package.json', 'examples/tidepool/package.json'];
  for (const path of paths) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await cp(join(repoRoot, path), join(dir, path));
  }
  const before = await readFile(join(dir, 'pnpm-lock.yaml'));
  const unchanged = await run(dir, frozen);
  assert.ok(unchanged.ok, unchanged.output);
  assert.deepEqual(await readFile(join(dir, 'pnpm-lock.yaml')), before);

  const consumer = 'examples/tidepool/package.json';
  const manifest = JSON.parse(await readFile(join(dir, consumer), 'utf8'));
  manifest.dependencies['@maquinista-dev/manifold'] = 'workspace:987.654.321';
  await json(dir, consumer, manifest);
  const stale = await run(dir, frozen);
  assert.equal(stale.ok, false);
  assert.match(stale.output, /ERR_PNPM_OUTDATED_LOCKFILE/);
  assert.deepEqual(await readFile(join(dir, 'pnpm-lock.yaml')), before);

  const mismatch = await run(dir, [...install, '--lockfile-only']);
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.output, /No matching version found for @maquinista-dev\/manifold@workspace:987\.654\.321 inside the workspace\. Available versions:/);
});

test('pnpm rejects an incompatible Node engine and runs configured pre/post hooks', async (t) => {
  const dir = await makeWorkRoot('manifold-pnpm-hooks-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  await standalone(dir);
  const append = (value) => `node -e "require('node:fs').appendFileSync('steps', '${value}')"`;
  const scripts = { preverify: append('before '), verify: append('verify '), postverify: append('after') };
  await json(dir, 'package.json', { private: true, engines: { node: '<1' }, scripts });
  const engine = await run(dir, install);
  assert.equal(engine.ok, false);
  assert.match(engine.output, /ERR_PNPM_UNSUPPORTED_ENGINE/);
  assert.match(engine.output, /<1/);
  await json(dir, 'package.json', { private: true, scripts });
  const hooks = await run(dir, ['run', 'verify']);
  assert.ok(hooks.ok, hooks.output);
  assert.equal(await readFile(join(dir, 'steps'), 'utf8'), 'before verify after');
});

test('pnpm refuses an unreviewed dependency install script', async (t) => {
  const work = await makeWorkRoot('manifold-build-policy-');
  t.after(() => rm(work, { recursive: true, force: true }));
  const dependency = join(work, 'dependency');
  const consumer = join(work, 'consumer');
  await mkdir(dependency);
  await mkdir(consumer);
  await standalone(consumer);
  await json(dependency, 'package.json', {
    name: 'manifold-build-policy-control',
    version: '1.0.0',
    scripts: { postinstall: 'node -e "throw new Error(\'unreviewed script ran\')"' },
  });
  const pack = await run(dependency, ['pack', '--pack-destination', work]);
  assert.ok(pack.ok, pack.output);
  await json(consumer, 'package.json', {
    private: true,
    dependencies: { 'manifold-build-policy-control': 'file:../manifold-build-policy-control-1.0.0.tgz' },
  });
  const denied = await run(consumer, install);
  assert.equal(denied.ok, false);
  assert.match(denied.output, /ERR_PNPM_IGNORED_BUILDS/);
  assert.match(denied.output, /manifold-build-policy-control/);
  assert.doesNotMatch(denied.output, /unreviewed script ran/);
});
