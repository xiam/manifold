/**
 * The real-compiler acceptance of the Typst figure recipe,
 * run by scripts/check-project-site.mjs. Everything the focused tests prove
 * against committed compiler output, proved here against the compiler:
 *
 *   1. bootstrap   the fixture's `pnpm run figures:bootstrap` installs the
 *                  locked binary (the only network step);
 *   2. hermetic    the fixture is copied twice into fresh directories outside
 *                  the repository and `figures:build` runs in each with every
 *                  fetch refused (compileEnv: all proxies to a closed port, no
 *                  TYPST_* variable) and only the vendored fonts and packages;
 *                  the two builds must be byte-identical, equal to the
 *                  committed outputs and provenance, and pass the unchanged
 *                  scanner; the raw compiler output must equal the focused
 *                  tests' fixtures (scripts/test/fixtures/typst/);
 *   3. visual      each figure meets the flattener's visual-equivalence
 *                  contract (scripts/lib/visual-equivalence.mjs) for its
 *                  kind, and the three mutation controls fail on the
 *                  diagraph figure, each naming its control;
 *   4. failures    a missing binary, a binary with the wrong checksum, a
 *                  missing vendored package, an invalid figure source, and a
 *                  changed theme, font or read data file without a rebuild
 *                  each fail with a precise message; none fetches, and none leaves a changed
 *                  output behind. A compile that bypasses the input check
 *                  proves the missing package is a refused download, never a
 *                  silent fetch.
 *
 * Returns the findings; an empty list is a pass. Compiles run one at a time:
 * they are the heavy part of this runner.
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, cp, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { compileFigure, sha256, svgAssetFindings } from '@maquinista-dev/manifold/tools';
import { MUTATIONS, visualEquivalence } from './visual-equivalence.mjs';

/** The figure whose raw output each focused-test fixture (scripts/test/fixtures/typst/, one per kind) is. */
const RAW_FIXTURE = { architecture: 'fletcher.svg', 'job-states': 'diagraph.svg', 'snapshot-usage': 'cetz-plot.svg', 'retention-sets': 'cetz.svg' };
const SKIPPED = new Set(['node_modules', 'dist', '.astro']);

function node(args, { cwd, env = process.env }) {
  return new Promise((done) => {
    execFile(process.execPath, args, { cwd, env, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      done({ ok: !error, output: `${stdout}${stderr}` });
    });
  });
}

/** A fresh copy of the fixture, as a consumer checks it out: no install, no build output. */
async function copyFixture(fixture, dir) {
  await cp(fixture, dir, { recursive: true, filter: (path) => !SKIPPED.has(basename(path)) });
  return dir;
}

/** The bytes of every figure output and the provenance, keyed by path. */
async function outputsOf(dir, spec) {
  const files = new Map();
  for (const f of spec.figures) files.set(f.output, await readFile(join(dir, f.output)));
  files.set('diagrams/provenance.json', await readFile(join(dir, 'diagrams', 'provenance.json')));
  return files;
}

const sameFiles = (a, b) => [...a.keys()].filter((k) => !b.has(k) || !a.get(k).equals(b.get(k)));

export async function figureAcceptance({ fixture, repoRoot, workRoot, out }) {
  const findings = [];
  const fail = (line) => {
    out(`  ✗ ${line.split('\n')[0]}`);
    findings.push(line);
  };
  const pass = (line) => out(`  ✓ ${line}`);
  const manifoldCli = join(repoRoot, 'packages', 'engine', 'dist', 'cli.js');
  const spec = JSON.parse(await readFile(join(fixture, 'figures', 'figures.json'), 'utf8'));
  const fontDir = join(fixture, 'figures', 'fonts');

  // 1. Bootstrap: the one network step, in the fixture itself, so every copy carries the binary.
  const bootstrap = await node([manifoldCli, 'figures', 'bootstrap'], { cwd: fixture });
  if (!bootstrap.ok) {
    fail(`figures:bootstrap failed:\n${bootstrap.output}`);
    return findings;
  }
  pass(`figures:bootstrap: ${bootstrap.output.trim().split('\n').at(-1)}`);

  // 2. Two hermetic builds in fresh copies.
  const builds = [];
  for (const name of ['figures-a', 'figures-b']) {
    const dir = await copyFixture(fixture, join(workRoot, name));
    const raw = join(workRoot, `${name}-raw`);
    const started = Date.now();
    const result = await node([manifoldCli, 'figures', 'build', '--raw', raw], { cwd: dir });
    if (!result.ok) {
      fail(`${name}: figures:build failed offline:\n${result.output}`);
      return findings;
    }
    builds.push({ name, dir, raw, files: await outputsOf(dir, spec) });
    pass(`${name}: figures:build with every fetch refused, ${spec.figures.length} figures in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  }
  const [a, b] = builds;
  const differ = sameFiles(a.files, b.files);
  if (differ.length > 0) fail(`the two builds differ in ${differ.join(', ')}`);
  else pass(`the two builds are byte-identical (${a.files.size} files)`);
  const committed = await outputsOf(fixture, spec);
  const provenanceOf = (bytes) => JSON.parse(bytes.toString('utf8')).typst;
  const stale = spec.figures.filter((f) => !committed.get(f.output).equals(a.files.get(f.output))).map((f) => f.output);
  if (stale.length > 0) fail(`the committed ${stale.join(', ')} are not what a fresh build writes — run pnpm run figures:build`);
  const fresh = provenanceOf(a.files.get('diagrams/provenance.json'));
  const recorded = provenanceOf(committed.get('diagrams/provenance.json'));
  // A build on another locked platform records its own binary; everything else must match.
  const comparable = (p) => ({ ...p, generator: { ...p?.generator, platform: undefined, binarySha256: undefined } });
  if (JSON.stringify(comparable(fresh)) !== JSON.stringify(comparable(recorded))) fail('the committed provenance is not what a fresh build records — run pnpm run figures:build');
  if (stale.length === 0 && JSON.stringify(comparable(fresh)) === JSON.stringify(comparable(recorded))) pass('the fresh outputs and provenance equal the committed ones');
  for (const f of spec.figures) {
    const scanned = svgAssetFindings(a.files.get(f.output).toString('utf8'));
    if (scanned.length > 0) fail(`${f.output}: ${scanned.join('; ')}`);
  }
  pass(`the unchanged scanner (svgAssetFindings) reports nothing for the ${spec.figures.length} figures`);
  for (const [name, file] of Object.entries(RAW_FIXTURE)) {
    const fixtureRaw = join(repoRoot, 'scripts', 'test', 'fixtures', 'typst', file);
    const rawPath = join(a.raw, `${name}.svg`);
    if (!existsSync(rawPath)) fail(`the figure ${name}, whose raw output is scripts/test/fixtures/typst/${file}, is no longer built`);
    else if (!existsSync(fixtureRaw) || !(await readFile(rawPath)).equals(await readFile(fixtureRaw))) fail(`${name}: the raw compiler output is not scripts/test/fixtures/typst/${file} — refresh that fixture from a build with --raw`);
  }

  // 3. The visual-equivalence contract, on the fresh compiler output.
  for (const f of spec.figures) {
    const before = await readFile(join(a.raw, `${f.name}.svg`), 'utf8');
    const after = a.files.get(f.output).toString('utf8');
    const result = visualEquivalence({ kind: f.kind, before, after, fontDir });
    const measured = `${result.changed} of ${result.total} pixels changed (${(result.ratio * 100).toFixed(4)} %), ${result.outside} outside the image boxes, limit ${result.limit * 100} %`;
    if (result.findings.length > 0) fail(`${f.name} (${f.kind}): ${result.findings.map((x) => `${x.control}: ${x.detail}`).join('; ')}`);
    else pass(`${f.name} (${f.kind}): ${measured}; labels, geometry and clipping hold`);
  }
  const graph = spec.figures.find((f) => f.kind === 'diagraph');
  if (!graph) fail('no diagraph figure, so the geometry and clipping mutation controls cannot run');
  else {
    const before = await readFile(join(a.raw, `${graph.name}.svg`), 'utf8');
    const after = a.files.get(graph.output).toString('utf8');
    for (const [name, mutate, control] of MUTATIONS) {
      const result = visualEquivalence({ kind: graph.kind, before, after: mutate(after), fontDir });
      const tripped = result.findings.filter((x) => x.control === control);
      if (tripped.length === 0) fail(`mutation control "${name}" did not trip ${control}: ${JSON.stringify(result.findings)}`);
      else pass(`mutation control "${name}" fails as required: ${control}: ${tripped[0].detail}`);
    }
  }

  // 4. Failure controls, each in its own fresh copy. A control passes when the
  //    build (or check) fails with the expected message and every output is
  //    still the committed one.
  const failureControl = async (label, mutate, command, expect, { compareProvenance = true } = {}) => {
    const dir = await copyFixture(fixture, join(workRoot, `figures-control-${findings.length}-${Date.now()}`));
    await mutate(dir);
    const result = await node(command, { cwd: dir });
    const unchanged = sameFiles(committed, await outputsOf(dir, spec)).filter((p) => compareProvenance || p !== 'diagrams/provenance.json').length === 0;
    if (result.ok) fail(`${label}: passed — the control did not detect the break`);
    else if (!expect.test(result.output)) fail(`${label}: failed for another reason than ${expect}:\n${result.output.slice(-1500)}`);
    else if (!unchanged) fail(`${label}: failed, but left a changed output behind`);
    else pass(`${label}: failed as required (${result.output.trim().split('\n').find((l) => expect.test(l)) ?? expect})`);
    await rm(dir, { recursive: true, force: true });
  };
  const build = [manifoldCli, 'figures', 'build'];
  const check = [manifoldCli, 'figures', 'check'];
  const fletcher = (dir) => join(dir, 'figures', 'packages', 'preview', 'fletcher');
  await failureControl('the Typst binary missing', (dir) => rm(join(dir, 'figures', '.bin', 'typst')), build, /figures\/\.bin\/typst is missing — run manifold figures bootstrap/);
  await failureControl('a Typst binary with the wrong checksum', (dir) => appendFile(join(dir, 'figures', '.bin', 'typst'), Buffer.from([0])), build, /figures\/\.bin\/typst has SHA-256 [0-9a-f]{64}, not the locked/);
  await failureControl('a vendored package missing', (dir) => rm(fletcher(dir), { recursive: true }), build, /package @preview\/fletcher:0\.5\.8 is not vendored/);
  {
    const dir = await copyFixture(fixture, join(workRoot, `figures-control-offline-${Date.now()}`));
    await rm(fletcher(dir), { recursive: true });
    let errText = '';
    try {
      await compileFigure({ root: dir, source: 'figures/architecture.typ' });
    } catch (error) {
      errText = String(error?.message ?? error);
    }
    const unchanged = sameFiles(committed, await outputsOf(dir, spec)).length === 0;
    const expect = /failed to download package .*@preview\/fletcher:0\.5\.8|Connection refused/s;
    const label = 'a vendored package missing, compiled past the input check: the download is refused, never made';
    if (!errText) fail(`${label}: passed — the control did not detect the break`);
    else if (!expect.test(errText)) fail(`${label}: failed for another reason than ${expect}:\n${errText.slice(-1500)}`);
    else if (!unchanged) fail(`${label}: failed, but left a changed output behind`);
    else pass(`${label}: failed as required (${errText.trim().split('\n').find((l) => expect.test(l)) ?? expect})`);
    await rm(dir, { recursive: true, force: true });
  }
  await failureControl('an invalid figure source', (dir) => appendFile(join(dir, 'figures', 'job-states.typ'), '\n#let = 1\n'), build, /typst compile figures\/job-states\.typ failed/);
  await failureControl('the theme changed without a rebuild', (dir) => appendFile(join(dir, 'figures', 'theme.typ'), '\n#let accent-2 = rgb("#000000")\n'), check, /figures\/theme\.typ: the theme changed since the figures were built \(stale provenance\)/);
  // A local file the compiler reads is part of the closure.
  // The build records it (from Typst's own --deps list), so changing it
  // without a rebuild is stale provenance.
  await failureControl(
    'a data file a figure reads changed without a rebuild',
    async (dir) => {
      await writeFile(join(dir, 'figures', 'label.txt'), 'First label\n');
      await appendFile(join(dir, 'figures', 'architecture.typ'), '\n#let label-text = read("label.txt")\n');
      const rebuilt = await node([manifoldCli, 'figures', 'build'], { cwd: dir });
      if (!rebuilt.ok) throw new Error(`control setup: the build with a data file failed:\n${rebuilt.output}`);
      // The control's own build rewrote the outputs; put the committed ones back so "no changed output" stays meaningful.
      for (const [path, bytes] of committed) if (path !== 'diagrams/provenance.json') await writeFile(join(dir, path), bytes);
      const provenance = JSON.parse(await readFile(join(dir, 'diagrams', 'provenance.json'), 'utf8'));
      if (!provenance.typst.figures.find((f) => f.name === 'architecture').inputs.some((i) => i.path === 'figures/label.txt')) throw new Error('control setup: the build did not record figures/label.txt as an input');
      // The provenance now records the data file; change only the data file.
      await writeFile(join(dir, 'figures', 'label.txt'), 'Completely different label\n');
    },
    check,
    /architecture: input figures\/label\.txt changed since the figures were built \(stale provenance\)/,
    { compareProvenance: false },
  );
  await failureControl(
    'a font replaced and relocked without a rebuild',
    async (dir) => {
      const lockPath = join(dir, 'figures', 'lock.json');
      const lock = JSON.parse(await readFile(lockPath, 'utf8'));
      const font = join(dir, 'figures', 'fonts', lock.fonts[1].file);
      await appendFile(font, Buffer.from([0]));
      lock.fonts[1].sha256 = sha256(await readFile(font));
      await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    },
    check,
    /figures\/lock\.json: the fonts changed since the figures were built \(stale provenance\)/,
  );
  await failureControl(
    'packaged normalizer digest mismatch in provenance (stale normalizer)',
    async (dir) => {
      const provPath = join(dir, 'diagrams', 'provenance.json');
      const prov = JSON.parse(await readFile(provPath, 'utf8'));
      prov.typst.normalizer.sha256 = '0'.repeat(64);
      await writeFile(provPath, `${JSON.stringify(prov, null, 2)}\n`);
    },
    check,
    /@maquinista-dev\/manifold\/tools\/flatten-svg: the normalizer changed since the figures were built \(stale provenance\)/,
    { compareProvenance: false },
  );
  return findings;
}
