/**
 * Focused tests for `@maquinista-dev/manifold/tools`'s Typst figure toolchain
 * No install, no network and no Typst:
 *
 *   - the committed inputs are the locked ones: every vendored package tree
 *     and every font file has the SHA-256 figures/lock.json records, and
 *     nothing is vendored that the lock does not name;
 *   - the lock itself is exact: pinned versions, the release and Typst
 *     Universe sources, SHA-256 digests, a license for every input;
 *   - the tree digest is the documented `sha256sum` listing, so a reviewer can
 *     reproduce it with shell tools;
 *   - bootstrap installs a binary only when both the archive and the binary
 *     inside it have the locked SHA-256, and leaves nothing behind when it
 *     refuses. Its download is replaced by a local archive built here.
 *
 * The real download and compile are proved by scripts/check-project-site.mjs.
 */

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  BINARY,
  binaryFindings,
  bootstrap,
  compileEnv,
  inputFindings,
  listFiles,
  lockFindings,
  packageDir,
  platformKey,
  sha256,
  specFindings,
  treeDigest,
} from '@maquinista-dev/manifold/tools';

const FIXTURE = resolve(fileURLToPath(import.meta.url), '..', '..', '..', 'examples', 'project-site');
const LOCK = JSON.parse(readFileSync(join(FIXTURE, 'figures', 'lock.json'), 'utf8'));
const clone = (value) => JSON.parse(JSON.stringify(value));

const scratch = mkdtempSync(join(tmpdir(), 'manifold-figures-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
let counter = 0;
const freshDir = () => {
  const dir = join(scratch, `case-${(counter += 1)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** A copy of the fixture's figures/ inputs (without any installed binary). */
function copyInputs() {
  const root = freshDir();
  cpSync(join(FIXTURE, 'figures'), join(root, 'figures'), { recursive: true, filter: (p) => !p.includes(`${join('figures', '.bin')}`) });
  return root;
}

describe('figures: the committed inputs are the locked ones', () => {
  test('every vendored package tree and font file has its locked SHA-256, and nothing unlocked is vendored', async () => {
    assert.deepEqual(await inputFindings(FIXTURE, LOCK), []);
  });
  test('the lock is exact: one Typst version, pinned packages, digests and licenses', () => {
    assert.deepEqual(lockFindings(LOCK), []);
    assert.equal(LOCK.typst.version, '0.14.2');
    assert.deepEqual(Object.keys(LOCK.typst.platforms).sort(), ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64']);
  });
  test('the vendored closure is what theme.typ imports plus their transitive imports', () => {
    const theme = readFileSync(join(FIXTURE, 'figures', 'theme.typ'), 'utf8');
    const direct = [...theme.matchAll(/^#import "@preview\/([a-z-]+):(\d+\.\d+\.\d+)"/gm)].map((m) => `${m[1]}:${m[2]}`);
    assert.deepEqual(direct.sort(), ['cetz-plot:0.1.4', 'cetz:0.5.2', 'diagraph:0.3.8', 'fletcher:0.5.8']);
    // Walk the imports inside the vendored sources: the closure must be exactly the lock.
    const closure = new Set();
    const pending = [...direct];
    while (pending.length > 0) {
      const id = pending.pop();
      if (closure.has(id)) continue;
      closure.add(id);
      const [name, version] = id.split(':');
      const dir = join(FIXTURE, 'figures', 'packages', 'preview', name, version);
      assert.ok(existsSync(dir), `${id} is imported but not vendored`);
      for (const file of execFileSync('find', [dir, '-name', '*.typ'], { encoding: 'utf8' }).trim().split('\n')) {
        for (const m of readFileSync(file, 'utf8').matchAll(/#import "@preview\/([a-z-]+):(\d+\.\d+\.\d+)"/g)) pending.push(`${m[1]}:${m[2]}`);
      }
    }
    assert.deepEqual([...closure].sort(), LOCK.packages.map((p) => `${p.name}:${p.version}`).sort());
  });
  test('every input has a license entry in LICENSES.md', () => {
    const licenses = readFileSync(join(FIXTURE, 'figures', 'LICENSES.md'), 'utf8');
    for (const p of LOCK.packages) assert.match(licenses, new RegExp(`\\| \`${p.name}\` \\| ${p.version.replace(/\./g, '\\.')} \\|`), `${p.name} ${p.version}`);
    for (const f of LOCK.fonts) assert.ok(licenses.includes(`\`${f.file}\``), f.file);
  });
  test('the code compiled into diagraph.wasm carries its own notices: Graphviz (EPL-1.0) and libexpat 2.7.5', () => {
    const covers = (input) => LOCK.notices.filter((n) => n.for.includes(input)).map((n) => n.file);
    assert.deepEqual(covers('Graphviz 16.1.0'), ['licenses/EPL-1.0.txt']);
    assert.deepEqual(covers('libexpat 2.7.5'), ['licenses/Expat-2.7.5-COPYING.txt']);
    assert.deepEqual(covers('cetz-plot 0.1.4'), ['licenses/GPL-3.0.txt']);
    const expat = readFileSync(join(FIXTURE, 'figures', 'licenses', 'Expat-2.7.5-COPYING.txt'), 'utf8');
    assert.match(expat, /^Copyright \(c\) 1998-2000 Thai Open Source Software Center Ltd and Clark Cooper$/m);
    assert.match(expat, /^Copyright \(c\) 2001-2025 Expat maintainers$/m);
    assert.match(expat, /The above copyright notice and this permission notice shall be included/);
    const licenses = readFileSync(join(FIXTURE, 'figures', 'LICENSES.md'), 'utf8');
    for (const n of LOCK.notices) assert.ok(licenses.includes(`\`${n.file}\``) || licenses.includes(`\`${n.file.replace('licenses/', '')}\``), n.file);
  });
  test('the binary directory is git-ignored', () => {
    assert.match(readFileSync(join(FIXTURE, 'figures', '.gitignore'), 'utf8'), /^\.bin\/$/m);
  });
});

describe('figures: the tree digest', () => {
  test('is SHA-256 over the sha256sum listing of the tree, in byte order of the path', async () => {
    const dir = freshDir();
    mkdirSync(join(dir, 'b'));
    writeFileSync(join(dir, 'b', 'x.typ'), 'x\n');
    writeFileSync(join(dir, 'B.typ'), 'B\n');
    writeFileSync(join(dir, 'a.typ'), 'a\n');
    assert.deepEqual(await listFiles(dir), ['B.typ', 'a.typ', 'b/x.typ']);
    const listing = ['B.typ', 'a.typ', 'b/x.typ'].map((f) => `${sha256(readFileSync(join(dir, f)))}  ${f}\n`).join('');
    assert.equal(await treeDigest(dir), sha256(listing));
  });
  test('ignores file modes and empty directories, and refuses a symbolic link', async () => {
    const dir = freshDir();
    writeFileSync(join(dir, 'a.typ'), 'a\n');
    const before = await treeDigest(dir);
    mkdirSync(join(dir, 'empty'));
    execFileSync('chmod', ['755', join(dir, 'a.typ')]);
    assert.equal(await treeDigest(dir), before);
    execFileSync('ln', ['-s', 'a.typ', join(dir, 'link.typ')]);
    await assert.rejects(treeDigest(dir), /link\.typ is a symbolic link/);
  });
});

describe('figures: input controls', () => {
  const cases = [
    ['a vendored package removed', (root) => rmSync(join(root, packageDir(LOCK.packages.find((p) => p.name === 'fletcher'))), { recursive: true }), /package @preview\/fletcher:0\.5\.8 is not vendored/],
    ['a vendored file edited', (root) => writeFileSync(join(root, packageDir(LOCK.packages.find((p) => p.name === 'diagraph')), 'lib.typ'), '// edited\n', { flag: 'a' }), /package @preview\/diagraph:0\.3\.8 tree SHA-256 is [0-9a-f]{64}, the lock says/],
    ['a file added to a vendored package', (root) => writeFileSync(join(root, packageDir(LOCK.packages[0]), 'extra.typ'), ''), /package @preview\/cetz:0\.3\.4 tree SHA-256/],
    ['a package vendored but not locked', (root) => cpSync(join(root, packageDir(LOCK.packages[0])), join(root, 'figures', 'packages', 'preview', 'cetz', '9.9.9'), { recursive: true }), /figures\/packages\/preview\/cetz\/9\.9\.9 is vendored but not locked/],
    ['a font file replaced', (root) => writeFileSync(join(root, 'figures', 'fonts', LOCK.fonts[0].file), 'not a font'), /font DejaVuSans\.ttf SHA-256 is [0-9a-f]{64}, the lock says/],
    ['a font file removed', (root) => rmSync(join(root, 'figures', 'fonts', LOCK.fonts[1].file)), /font DejaVuSans-Bold\.ttf is not in figures\/fonts\//],
    ['an unlocked font added', (root) => writeFileSync(join(root, 'figures', 'fonts', 'Other.otf'), 'x'), /figures\/fonts\/Other\.otf is a font the lock does not name/],
    ['the libexpat notice removed', (root) => rmSync(join(root, 'figures', 'licenses', 'Expat-2.7.5-COPYING.txt')), /the notice figures\/licenses\/Expat-2\.7\.5-COPYING\.txt \(libexpat 2\.7\.5, compiled into diagraph 0\.3\.8's graphviz_interface\/diagraph\.wasm\) is missing/],
    ['the libexpat notice edited', (root) => writeFileSync(join(root, 'figures', 'licenses', 'Expat-2.7.5-COPYING.txt'), 'MIT\n'), /the notice figures\/licenses\/Expat-2\.7\.5-COPYING\.txt has SHA-256 [0-9a-f]{64}, the lock says/],
  ];
  for (const [name, mutate, expected] of cases) {
    test(`${name} is reported`, async () => {
      const root = copyInputs();
      assert.deepEqual(await inputFindings(root, LOCK), [], 'the copy starts clean');
      mutate(root);
      const problems = await inputFindings(root, LOCK);
      assert.ok(problems.some((p) => expected.test(p)), JSON.stringify(problems, null, 2));
    });
  }
  const lockCases = [
    ['a range instead of an exact Typst version', (l) => { l.typst.version = '^0.14.2'; }, /typst\.version "\^0\.14\.2" is not an exact version/],
    ['a download from elsewhere', (l) => { l.typst.platforms['linux-x64'].url = 'https://mirror.invalid/typst.tar.xz'; }, /linux-x64\.url is not the v0\.14\.2 release/],
    ['a package version range', (l) => { l.packages[0].version = '0.3'; }, /version is not exact/],
    ['a package from elsewhere', (l) => { l.packages[0].source = 'https://example.invalid/cetz.tar.gz'; }, /source is not its Typst Universe archive/],
    ['a package without a tree digest', (l) => { delete l.packages[0].treeSha256; }, /treeSha256 is not a SHA-256/],
    ['a package without a license', (l) => { l.packages[0].license = ''; }, /no license recorded/],
    ['a package locked twice', (l) => { l.packages.push(clone(l.packages[0])); }, /locked twice/],
    ['a font without a digest', (l) => { l.fonts[0].sha256 = 'abc'; }, /sha256 is not a SHA-256/],
    ['no notices at all', (l) => { l.notices = []; }, /notices is empty/],
    ['a notice that does not say what it covers', (l) => { l.notices[0].for = ''; }, /does not say which input it covers/],
    ['a notice outside figures/licenses/', (l) => { l.notices[0].file = '../x.txt'; }, /is not a file under figures\/licenses\//],
  ];
  for (const [name, edit, expected] of lockCases) {
    test(`${name} in the lock is reported`, () => {
      const lock = clone(LOCK);
      edit(lock);
      assert.ok(lockFindings(lock).some((p) => expected.test(p)), JSON.stringify(lockFindings(lock), null, 2));
    });
  }
});

// --- Bootstrap, against a local archive ------------------------------------

/** A lock whose linux-x64 entry describes a small archive built here, and the archive's bytes. */
function fakeRelease(binary = Buffer.from('#!/bin/sh\necho typst 0.14.2\n')) {
  const dir = freshDir();
  mkdirSync(join(dir, 'typst-x86_64-unknown-linux-musl'));
  writeFileSync(join(dir, 'typst-x86_64-unknown-linux-musl', 'typst'), binary);
  writeFileSync(join(dir, 'typst-x86_64-unknown-linux-musl', 'LICENSE'), 'license\n');
  const archive = join(dir, 'typst.tar.xz');
  execFileSync('tar', ['-cJf', archive, '-C', dir, 'typst-x86_64-unknown-linux-musl']);
  const bytes = readFileSync(archive);
  const lock = clone(LOCK);
  Object.assign(lock.typst.platforms['linux-x64'], { archiveSha256: sha256(bytes), binarySha256: sha256(binary) });
  return { lock, bytes, binary };
}

describe('figures: bootstrap', () => {
  test('installs the binary when the archive and the binary have the locked digests, then does nothing', async () => {
    const root = freshDir();
    const { lock, bytes, binary } = fakeRelease();
    const urls = [];
    const fetchBytes = async (url) => {
      urls.push(url);
      return bytes;
    };
    const first = await bootstrap({ root, lock, key: 'linux-x64', fetchBytes });
    assert.deepEqual(first, { installed: true, sha256: sha256(binary) });
    assert.deepEqual(urls, [lock.typst.platforms['linux-x64'].url]);
    assert.deepEqual(readFileSync(join(root, BINARY)), binary);
    assert.equal(statSync(join(root, BINARY)).mode & 0o111, 0o111, 'the binary is executable');
    assert.deepEqual(await binaryFindings(root, lock, 'linux-x64'), []);
    const second = await bootstrap({ root, lock, key: 'linux-x64', fetchBytes });
    assert.equal(second.installed, false);
    assert.equal(urls.length, 1, 'an installed, matching binary is not downloaded again');
  });
  test('refuses an archive whose SHA-256 is not the locked one, and installs nothing', async () => {
    const root = freshDir();
    const { lock, bytes } = fakeRelease();
    const tampered = Buffer.concat([bytes, Buffer.from('x')]);
    await assert.rejects(bootstrap({ root, lock, key: 'linux-x64', fetchBytes: async () => tampered }), /refusing https:\/\/github\.com\/typst\/typst\/releases\/download\/v0\.14\.2\/typst-x86_64-unknown-linux-musl\.tar\.xz: its SHA-256 is [0-9a-f]{64}, the lock says/);
    assert.equal(existsSync(join(root, BINARY)), false);
    assert.deepEqual(await listFiles(join(root, 'figures', '.bin')), [], 'no download is left behind');
  });
  test('refuses a binary whose SHA-256 is not the locked one, even inside a matching archive', async () => {
    const root = freshDir();
    const { lock, bytes } = fakeRelease();
    lock.typst.platforms['linux-x64'].binarySha256 = '0'.repeat(64);
    await assert.rejects(bootstrap({ root, lock, key: 'linux-x64', fetchBytes: async () => bytes }), /refusing typst-x86_64-unknown-linux-musl\/typst from .*: its SHA-256 is [0-9a-f]{64}, the lock says 0{64}/);
    assert.equal(existsSync(join(root, BINARY)), false);
  });
  test('replaces an installed binary that is not the locked one', async () => {
    const root = freshDir();
    const { lock, bytes, binary } = fakeRelease();
    mkdirSync(join(root, 'figures', '.bin'), { recursive: true });
    writeFileSync(join(root, BINARY), 'stale');
    assert.match((await binaryFindings(root, lock, 'linux-x64'))[0], /has SHA-256 [0-9a-f]{64}, not the locked .* run manifold figures bootstrap/);
    await bootstrap({ root, lock, key: 'linux-x64', fetchBytes: async () => bytes });
    assert.deepEqual(readFileSync(join(root, BINARY)), binary);
  });
  test('refuses a platform the lock does not name, without downloading', async () => {
    let fetched = false;
    await assert.rejects(
      bootstrap({ root: freshDir(), lock: LOCK, key: 'win32-x64', fetchBytes: async () => { fetched = true; } }),
      /no Typst binary is locked for this platform \(win32-x64\); locked: linux-x64, linux-arm64, darwin-x64, darwin-arm64/,
    );
    assert.equal(fetched, false);
  });
  test('a missing binary is reported with the remedy', async () => {
    assert.deepEqual(await binaryFindings(freshDir(), LOCK, 'linux-x64'), ['the Typst binary figures/.bin/typst is missing — run manifold figures bootstrap (or pnpm run figures:bootstrap)']);
    assert.equal(platformKey('linux', 'x64'), 'linux-x64');
  });
});

describe('figures: the compile phase, without a compiler', () => {
  test('the compile environment refuses every fetch and drops every Typst variable', () => {
    const env = compileEnv({ PATH: '/usr/bin', HOME: '/h', TYPST_PACKAGE_PATH: '/elsewhere', TYPST_FONT_PATHS: '/fonts', typst_cert: 'x', https_proxy: 'http://proxy.invalid:3128', NO_PROXY: '*', no_proxy: '*' });
    assert.deepEqual(env, {
      PATH: '/usr/bin',
      HOME: '/h',
      HTTPS_PROXY: 'http://127.0.0.1:9',
      HTTP_PROXY: 'http://127.0.0.1:9',
      ALL_PROXY: 'http://127.0.0.1:9',
      https_proxy: 'http://127.0.0.1:9',
      http_proxy: 'http://127.0.0.1:9',
      all_proxy: 'http://127.0.0.1:9',
    });
  });
  test('figures/figures.json covers every figure kind, each figure where the recipe puts it', () => {
    const spec = JSON.parse(readFileSync(join(FIXTURE, 'figures', 'figures.json'), 'utf8'));
    assert.deepEqual(specFindings(spec), []);
    assert.deepEqual([...new Set(spec.figures.map((f) => f.kind))].sort(), ['cetz', 'cetz-plot', 'diagraph', 'fletcher']);
    for (const f of spec.figures) assert.ok(existsSync(join(FIXTURE, f.source)), f.source);
  });
  test('a malformed figure list is refused', () => {
    const bad = { figures: [
      { name: 'A', kind: 'fletcher', source: 'figures/A.typ', output: 'public/diagrams/A.svg' },
      { name: 'b', kind: 'mermaid', source: 'figures/b.typ', output: 'public/diagrams/b.svg' },
      { name: 'c', kind: 'cetz', source: 'elsewhere/c.typ', output: 'public/c.svg' },
      { name: 'c', kind: 'cetz', source: 'figures/c.typ', output: 'public/diagrams/c.svg' },
    ] };
    const problems = specFindings(bad).join('\n');
    for (const expected of [/figure name "A" is not a lowercase slug/, /kind "mermaid" is not one of/, /source must be figures\/c\.typ/, /output must be public\/diagrams\/c\.svg/, /figure c is listed twice/]) assert.match(problems, expected);
    assert.deepEqual(specFindings({ figures: [] }), ['figures/figures.json lists no figure']);
  });
});
