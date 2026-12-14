import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, posix, resolve } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';

export const MANIFOLD = '@maquinista-dev/manifold';
const SUBPATHS = ['content', 'render', 'metadata', 'surfaces', 'verify', 'themes', 'tools', 'astro'];
const SHIPPED_ASTRO_ROUTES = ['src/astro/routes/LandingRoute.astro', 'src/astro/routes/DocumentRoute.astro'];
const THEME_EXPORTS = [
  './themes/Head.astro',
  './themes/ledger/Landing.astro',
  './themes/ledger/DocumentLayout.astro',
  './themes/ledger/Note.astro',
  './themes/ledger/Diagram.astro',
  './themes/ledger/Figure.astro',
  './themes/ledger/theme.css',
  './themes/harbor/Landing.astro',
  './themes/harbor/DocumentLayout.astro',
  './themes/harbor/Note.astro',
  './themes/harbor/Diagram.astro',
  './themes/harbor/Figure.astro',
  './themes/harbor/theme.css',
];
const THEME_LICENSES = [
  'themes/ledger/fonts/OFL-SourceSerif4.md',
  'themes/ledger/fonts/OFL-IBMPlexMono.txt',
  'themes/ledger/fonts/PROVENANCE.md',
  'themes/harbor/fonts/OFL-Inter.txt',
  'themes/harbor/fonts/OFL-JetBrainsMono.txt',
  'themes/harbor/fonts/PROVENANCE.md',
];
const exec = promisify(execFile);

function astroRelativeSpecifiers(source) {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(source)?.[1] ?? '';
  const scripts = [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const code = [frontmatter, ...scripts].join('\n');
  const specifiers = [];
  const patterns = [
    /\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) specifiers.push(match[1]);
  }
  return specifiers;
}

function cssAssetUrls(source) {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const urls = [];
  for (const match of withoutComments.matchAll(/url\(\s*(?:'([^']*)'|"([^"]*)"|([^)'"\s]+))\s*\)/gi)) {
    urls.push(match[1] ?? match[2] ?? match[3] ?? '');
  }
  for (const match of withoutComments.matchAll(/@import\s+(?:url\(\s*)?(?:'([^']*)'|"([^"]*)")/gi)) {
    urls.push(match[1] ?? match[2] ?? '');
  }
  return urls;
}

function archiveFilename(version) {
  return `maquinista-dev-manifold-${version}.tgz`;
}

export function archiveDigests(bytes) {
  return {
    size: bytes.length,
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

async function tar(args) {
  // Use binary stdout for file contents. Tar errors reject the command.
  const { stdout } = await exec('tar', args, { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 });
  return stdout;
}

export async function inspectArchive(tarball, expected) {
  const bytes = await readFile(tarball);
  // Use a private snapshot so inventory, file contents and digests all describe
  // the very same bytes even if the supplied path is changed during inspection.
  const work = await mkdtemp(join(tmpdir(), 'manifold-inspect-'));
  try {
    const snapshot = join(work, 'archive.tgz');
    await writeFile(snapshot, bytes);
    const text = (await tar(['-tzf', snapshot])).toString('utf8').trimEnd();
    const entries = text.split('\n');
    if (entries.some((entry) => !/^package\/(?:[A-Za-z0-9_@.-]+\/)*[A-Za-z0-9_@.-]+$/.test(entry)
      || entry.split('/').some((part) => part === '.' || part === '..'))
      || new Set(entries).size !== entries.length) {
      throw new Error('archive contains an invalid or duplicate package path');
    }
    const types = (await tar(['-tvzf', snapshot])).toString('utf8').trimEnd().split('\n');
    if (types.length !== entries.length || types.some((line) => !line.startsWith('-'))) {
      throw new Error('archive must contain only regular files');
    }
    const files = entries.map((entry) => entry.slice('package/'.length)).sort();
    const shipped = new Set(files);
    const requireFile = (path) => {
      if (!shipped.has(path)) throw new Error(`archive is missing ${path}`);
    };
    await tar(['-xzf', snapshot, '-C', work]);
    const read = (name) => readFile(join(work, 'package', name));
    const json = async (name) => {
      requireFile(name);
      return JSON.parse(await read(name));
    };

    const manifest = await json('package.json');
    if (manifest.name !== MANIFOLD || manifest.name !== expected.name || manifest.version !== expected.version
      || basename(tarball) !== archiveFilename(expected.version)) {
      throw new Error(`archive identity ${manifest.name}@${manifest.version} or filename disagrees with ${expected.name}@${expected.version}`);
    }
    if (manifest.private !== true || manifest.publishConfig !== undefined) {
      throw new Error('archive manifest must prohibit registry publication');
    }
    // Verify the shipped export map as well as the required public entrypoints.
    for (const subpath of SUBPATHS) {
      requireFile(`dist/${subpath}.js`);
      requireFile(`dist/${subpath}.d.ts`);
      requireFile(`dist/${subpath}.js.map`);
      requireFile(`dist/${subpath}.d.ts.map`);
      const entry = manifest.exports?.[`./${subpath}`];
      if (!entry || typeof entry !== 'object') throw new Error(`archive is missing object export ./${subpath}`);
    }
    for (const themeExport of THEME_EXPORTS) {
      if (manifest.exports?.[themeExport] !== themeExport) {
        throw new Error(`archive is missing theme export ${themeExport}`);
      }
      requireFile(themeExport.slice(2));
    }
    for (const routeFile of SHIPPED_ASTRO_ROUTES) {
      requireFile(routeFile);
    }
    if (expected.exports && !isDeepStrictEqual(manifest.exports, expected.exports)) {
      throw new Error('archive exports differ from the package manifest');
    }
    if (expected.bin && !isDeepStrictEqual(manifest.bin, expected.bin)) {
      throw new Error('archive bin differs from the package manifest');
    }
    for (const [subpath, conditions] of Object.entries(manifest.exports)) {
      if (typeof conditions === 'string') {
        if (
          !conditions.startsWith('./themes/')
          || !/\.(astro|css)$/.test(conditions)
          || conditions.split('/').some((part) => part === '..')
          || subpath !== conditions
        ) {
          throw new Error(`archive string export ${subpath} must point to a .astro or .css file under ./themes/`);
        }
        requireFile(conditions.slice(2));
        continue;
      }
      if (!conditions || typeof conditions !== 'object') {
        throw new Error(`archive export ${subpath} has an invalid target`);
      }
      for (const key of ['types', 'import']) {
        const target = conditions[key];
        if (typeof target !== 'string' || !target.startsWith('./')) {
          throw new Error(`archive export ${subpath} has an invalid ${key} target`);
        }
        requireFile(target.slice(2));
      }
    }
    if (manifest.bin !== undefined) {
      const bins = typeof manifest.bin === 'string' ? { [manifest.name]: manifest.bin } : manifest.bin;
      if (!bins || typeof bins !== 'object' || Object.keys(bins).length === 0) {
        throw new Error('archive bin must name at least one executable entry');
      }
      for (const [binName, target] of Object.entries(bins)) {
        if (typeof target !== 'string' || !target.startsWith('./')) {
          throw new Error(`archive bin ${binName} has an invalid target`);
        }
        const rel = target.slice(2);
        requireFile(rel);
        const content = (await read(rel)).toString('utf8');
        if (!content.startsWith('#!/usr/bin/env node\n')) {
          throw new Error(`archive bin ${binName} (${rel}) must start with #!/usr/bin/env node`);
        }
      }
    }

    const pins = await json('consumer-pins.json');
    if (pins.manifold !== manifest.version) throw new Error('consumer-pins.json version disagrees with archive');
    if (expected.pins && !(await read('consumer-pins.json')).equals(expected.pins)) {
      throw new Error('archived consumer-pins.json differs from the generated pins');
    }
    requireFile('LICENSE');
    if (expected.license && !(await read('LICENSE')).equals(expected.license)) {
      throw new Error('archived LICENSE differs from the package license');
    }
    requireFile('NOTICE');
    const noticeBytes = await read('NOTICE');
    if (expected.notice && !noticeBytes.equals(expected.notice)) {
      throw new Error('archived NOTICE differs from the package notice');
    }
    const noticeText = noticeBytes.toString('utf8');
    for (const phrase of ['SIL Open Font License', 'Source Serif 4', 'IBM Plex Mono', 'Inter', 'JetBrains Mono']) {
      if (!noticeText.includes(phrase)) {
        throw new Error(`archived NOTICE must mention ${phrase}`);
      }
    }
    for (const licenseFile of THEME_LICENSES) {
      requireFile(licenseFile);
    }
    for (const routeFile of SHIPPED_ASTRO_ROUTES) {
      requireFile(routeFile);
    }
    for (const file of files.filter((entry) => entry.startsWith('themes/') && entry.endsWith('.astro'))) {
      const source = (await read(file)).toString('utf8');
      for (const specifier of astroRelativeSpecifiers(source)) {
        if (specifier.startsWith('.')) {
          const target = posix.normalize(posix.join(posix.dirname(file), specifier));
          if (target === '..' || target.startsWith('../') || posix.isAbsolute(target)) {
            throw new Error(`${file} imports ${specifier}, which escapes the package root`);
          }
          requireFile(target);
        } else if (specifier.startsWith(`${MANIFOLD}/`)) {
          const exported = `./${specifier.slice(MANIFOLD.length + 1)}`;
          if (manifest.exports?.[exported] === undefined) {
            throw new Error(`${file} imports unexported package subpath ${specifier}`);
          }
        }
      }
    }
    for (const file of files.filter((entry) => entry.startsWith('themes/') && entry.endsWith('.css'))) {
      const source = (await read(file)).toString('utf8');
      for (const rawUrl of cssAssetUrls(source)) {
        const cleaned = rawUrl.trim();
        if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('#')) continue;
        if (/^(?:https?:)?\/\//i.test(cleaned)) {
          throw new Error(`${file} references remote URL ${cleaned}`);
        }
        if (cleaned.startsWith('/')) {
          throw new Error(`${file} references absolute asset URL ${cleaned}`);
        }
        const stripped = cleaned.replace(/[?#][\s\S]*$/, '');
        const target = posix.normalize(posix.join(posix.dirname(file), stripped));
        if (target === '..' || target.startsWith('../') || posix.isAbsolute(target)) {
          throw new Error(`${file} references ${cleaned}, which escapes the package root`);
        }
        requireFile(target);
      }
    }
    for (const path of files.filter((file) => file.endsWith('.map'))) {
      const map = await json(path);
      if (map.sourceRoot || !Array.isArray(map.sources) || map.sources.length === 0) {
        throw new Error(`${path} must declare sources relative to the map`);
      }
      for (const source of map.sources) {
        if (typeof source !== 'string' || posix.isAbsolute(source)) {
          throw new Error(`${path} has an invalid source reference`);
        }
        requireFile(posix.normalize(posix.join(posix.dirname(path), source)));
      }
    }
    return { name: manifest.name, version: manifest.version, files, ...archiveDigests(bytes) };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function checkoutContract(repoRoot) {
  const pkg = join(repoRoot, 'packages', 'engine');
  const [manifest, pins, license, notice, head] = await Promise.all([
    readFile(join(pkg, 'package.json'), 'utf8'),
    readFile(join(pkg, 'consumer-pins.json')),
    readFile(join(pkg, 'LICENSE')),
    readFile(join(pkg, 'NOTICE')),
    exec('git', ['rev-parse', 'HEAD'], { cwd: repoRoot }),
  ]);
  const { name, version, exports, bin } = JSON.parse(manifest);
  return { name, version, exports, bin, pins, license, notice, source: head.stdout.trim() };
}

function checksums(metadata, filename) {
  const sha512 = Buffer.from(metadata.integrity.slice('sha512-'.length), 'base64').toString('hex');
  return {
    'SHA256SUMS': `${metadata.sha256}  ${filename}\n`,
    'SHA512SUMS': `${sha512}  ${filename}\n`,
  };
}

export async function verifyArchiveBundle({ repoRoot, destination }) {
  const expected = await checkoutContract(repoRoot);
  const filename = archiveFilename(expected.version);
  const tarball = resolve(destination, filename);
  const claimed = JSON.parse(await readFile(join(destination, 'archive.json'), 'utf8'));
  const actualDigests = archiveDigests(await readFile(tarball));
  for (const key of ['size', 'integrity', 'sha256']) {
    if (actualDigests[key] !== claimed[key]) throw new Error(`archive ${key} disagrees with archive.json`);
  }
  const inspected = await inspectArchive(tarball, expected);
  const actual = { ...inspected, source: expected.source };
  // Compare the independently derived manifest even after the early digest
  // check. If the archive changed between reads it cannot pass verification.
  if (JSON.stringify(claimed) !== JSON.stringify(actual)) throw new Error('archive metadata differs from archive.json');
  for (const [file, content] of Object.entries(checksums(actual, filename))) {
    if (await readFile(join(destination, file), 'utf8') !== content) {
      throw new Error(`${file} disagrees with archive bytes`);
    }
  }
  return { tarball, ...actual };
}

/** Every gate reads the tarball and sidecars produced by pnpm pack. */
export async function packArchive({ repoRoot, destination, env = process.env }) {
  const expected = await checkoutContract(repoRoot);
  const filename = archiveFilename(expected.version);
  destination = resolve(destination);
  const parent = dirname(destination);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, '.manifold-pack-'));
  try {
    await exec('pnpm', ['-C', 'packages/engine', 'pack', '--pack-destination', staging], {
      cwd: repoRoot, env,
    });
    const products = await readdir(staging);
    if (products.length !== 1 || products[0] !== filename) {
      throw new Error(`packer must produce exactly ${filename}`);
    }
    const metadata = { ...await inspectArchive(join(staging, filename), expected), source: expected.source };
    await writeFile(join(staging, 'archive.json'), `${JSON.stringify(metadata, null, 2)}\n`);
    for (const [file, content] of Object.entries(checksums(metadata, filename))) {
      await writeFile(join(staging, file), content);
    }
    // The caller supplies a fresh destination. A non-empty bundle is never
    // replaced, including when concurrent producers pick the same path.
    await rename(staging, destination);
    return { tarball: join(destination, filename), ...metadata };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
