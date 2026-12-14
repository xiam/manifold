/**
 * Locked offline Typst figure toolchain (`manifold figures bootstrap|verify|build|check`).
 *
 * Node built-ins only (plus system `tar` for `.tar.xz` extraction during
 * `bootstrap`). Binds `diagrams/provenance.json`'s `typst.normalizer` directly
 * to the executing packaged normalizer module (`dist/tools/flatten-svg.js`,
 * `PACKAGED_NORMALIZER_ID`), with optional legacy local `normalizerPath`.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Finding } from '../verify.js';
import {
  FIGURE_KINDS,
  OFFLINE_PROXY,
  PACKAGED_NORMALIZER_ID,
  THEME,
  TYPST_FLAGS,
  packagedNormalizerBytes,
  svgAssetFindings,
  typstProvenanceFindings,
} from './diagrams.js';
import { flattenSvg } from './flatten-svg.js';

export const FIGURES = 'figures';
export const LOCK = 'figures/lock.json';
export const BINARY = 'figures/.bin/typst';
export const FIGURES_SPEC = 'figures/figures.json';
export const PROVENANCE = 'diagrams/provenance.json';

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

export type FigureLockPlatform = {
  url: string;
  archiveSha256: string;
  member: string;
  binarySha256: string;
};

export type FigureLockPackage = {
  namespace: string;
  name: string;
  version: string;
  source: string;
  archiveSha256: string;
  treeSha256: string;
  license: string;
};

export type FigureLockFont = {
  file: string;
  family?: string;
  source?: string;
  license: string;
  sha256: string;
};

export type FigureLockNotice = {
  file: string;
  for: string;
  source: string;
  sha256: string;
};

export type FigureLock = {
  typst?: { version?: string; platforms?: Record<string, FigureLockPlatform> };
  packages?: FigureLockPackage[];
  fonts?: FigureLockFont[];
  notices?: FigureLockNotice[];
};

export type FigureSpecEntry = {
  name: string;
  kind: string;
  source: string;
  output: string;
};

export type FigureSpec = {
  figures?: FigureSpecEntry[];
};

/** The lock's name for the platform Node runs on, e.g. `linux-x64`. */
export const platformKey = (platform: string = process.platform, arch: string = process.arch): string => `${platform}-${arch}`;

/** Every regular file below `dir`, as sorted POSIX paths relative to it. Symlinks are refused. */
export async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const visit = async (at: string): Promise<void> => {
    for (const entry of await readdir(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`${relative(dir, path)} is a symbolic link; vendored inputs must be plain files`);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) out.push(relative(dir, path).split(sep).join('/'));
      else throw new Error(`${relative(dir, path)} is not a regular file`);
    }
  };
  await visit(dir);
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Deterministic SHA-256 tree digest matching `find . -type f | ... | xargs sha256sum | sha256sum`. */
export async function treeDigest(dir: string): Promise<string> {
  const lines: string[] = [];
  for (const file of await listFiles(dir)) lines.push(`${sha256(await readFile(join(dir, file)))}  ${file}\n`);
  return sha256(lines.join(''));
}

const HEX64 = /^[0-9a-f]{64}$/;
const EXACT = /^\d+\.\d+\.\d+$/;

/** Shape findings for a parsed `figures/lock.json`. */
export function lockFindings(lock: FigureLock | undefined): string[] {
  const problems: string[] = [];
  const { typst, packages, fonts } = lock ?? {};
  if (!EXACT.test(typst?.version ?? '')) problems.push(`typst.version ${JSON.stringify(typst?.version)} is not an exact version`);
  const platforms = Object.entries(typst?.platforms ?? {});
  if (platforms.length === 0) problems.push('typst.platforms is empty');
  for (const [key, p] of platforms) {
    if (!String(p.url ?? '').startsWith(`https://github.com/typst/typst/releases/download/v${typst?.version}/`)) {
      problems.push(`typst.platforms.${key}.url is not the v${typst?.version} release`);
    }
    for (const field of ['archiveSha256', 'binarySha256'] as const) {
      if (!HEX64.test(p[field] ?? '')) problems.push(`typst.platforms.${key}.${field} is not a SHA-256`);
    }
    if (typeof p.member !== 'string' || !p.member.endsWith('/typst') || p.member.includes('..')) {
      problems.push(`typst.platforms.${key}.member is not a path to the typst binary`);
    }
  }
  const seen = new Set<string>();
  for (const p of packages ?? []) {
    const id = `@${p.namespace}/${p.name}:${p.version}`;
    if (p.namespace !== 'preview') problems.push(`${id}: only the preview namespace is vendored`);
    if (!/^[a-z][a-z0-9-]*$/.test(p.name ?? '')) problems.push(`${id}: name is not a package name`);
    if (!EXACT.test(p.version ?? '')) problems.push(`${id}: version is not exact`);
    if (seen.has(id)) problems.push(`${id}: locked twice`);
    seen.add(id);
    if (p.source !== `https://packages.typst.org/preview/${p.name}-${p.version}.tar.gz`) {
      problems.push(`${id}: source is not its Typst Universe archive`);
    }
    for (const field of ['archiveSha256', 'treeSha256'] as const) {
      if (!HEX64.test(p[field] ?? '')) problems.push(`${id}: ${field} is not a SHA-256`);
    }
    if (typeof p.license !== 'string' || p.license === '') problems.push(`${id}: no license recorded`);
  }
  if ((packages ?? []).length === 0) problems.push('packages is empty');
  for (const f of fonts ?? []) {
    if (!/^[\w.-]+\.(?:ttf|otf)$/.test(f.file ?? '')) problems.push(`font ${JSON.stringify(f.file)} is not a font file name`);
    if (!HEX64.test(f.sha256 ?? '')) problems.push(`font ${f.file}: sha256 is not a SHA-256`);
    if (typeof f.license !== 'string' || f.license === '') problems.push(`font ${f.file}: no license recorded`);
  }
  if ((fonts ?? []).length === 0) problems.push('fonts is empty');
  for (const n of lock?.notices ?? []) {
    if (!/^licenses\/[\w.-]+$/.test(n.file ?? '')) problems.push(`notice ${JSON.stringify(n.file)} is not a file under figures/licenses/`);
    if (!HEX64.test(n.sha256 ?? '')) problems.push(`notice ${n.file}: sha256 is not a SHA-256`);
    if (typeof n.for !== 'string' || n.for === '') problems.push(`notice ${n.file}: does not say which input it covers`);
    if (!String(n.source ?? '').startsWith('https://')) problems.push(`notice ${n.file}: source is not an https URL`);
  }
  if ((lock?.notices ?? []).length === 0) problems.push('notices is empty');
  return problems;
}

export async function readLock(root: string): Promise<FigureLock> {
  return JSON.parse(await readFile(join(root, LOCK), 'utf8')) as FigureLock;
}

export const packageDir = (p: { namespace: string; name: string; version: string }): string =>
  `${FIGURES}/packages/${p.namespace}/${p.name}/${p.version}`;

/** Check every committed package tree, font, and license notice against `figures/lock.json`. */
export async function inputFindings(root: string, lock: FigureLock): Promise<string[]> {
  const problems = [...lockFindings(lock)];
  for (const p of lock.packages ?? []) {
    const dir = join(root, packageDir(p));
    if (!existsSync(dir)) {
      problems.push(`package @${p.namespace}/${p.name}:${p.version} is not vendored at ${packageDir(p)}`);
      continue;
    }
    const digest = await treeDigest(dir);
    if (digest !== p.treeSha256) problems.push(`package @${p.namespace}/${p.name}:${p.version} tree SHA-256 is ${digest}, the lock says ${p.treeSha256}`);
  }
  const packagesRoot = join(root, FIGURES, 'packages');
  if (existsSync(packagesRoot)) {
    const locked = new Set((lock.packages ?? []).map((p) => `${p.namespace}/${p.name}/${p.version}`));
    for (const file of await listFiles(packagesRoot)) {
      const key = file.split('/').slice(0, 3).join('/');
      if (!locked.has(key)) {
        problems.push(`figures/packages/${key} is vendored but not locked`);
        locked.add(key);
      }
    }
  }
  const fontsDir = join(root, FIGURES, 'fonts');
  const lockedFonts = new Set((lock.fonts ?? []).map((f) => f.file));
  for (const f of lock.fonts ?? []) {
    const path = join(fontsDir, f.file);
    if (!existsSync(path)) problems.push(`font ${f.file} is not in figures/fonts/`);
    else {
      const digest = sha256(await readFile(path));
      if (digest !== f.sha256) problems.push(`font ${f.file} SHA-256 is ${digest}, the lock says ${f.sha256}`);
    }
  }
  for (const n of lock.notices ?? []) {
    const path = join(root, FIGURES, n.file);
    if (!existsSync(path)) problems.push(`the notice figures/${n.file} (${n.for}) is missing`);
    else {
      const digest = sha256(await readFile(path));
      if (digest !== n.sha256) problems.push(`the notice figures/${n.file} has SHA-256 ${digest}, the lock says ${n.sha256}`);
    }
  }
  if (existsSync(fontsDir)) {
    for (const file of await listFiles(fontsDir)) {
      if (/\.(?:ttf|otf|ttc|otc|woff2?)$/i.test(file) && !lockedFonts.has(file)) {
        problems.push(`figures/fonts/${file} is a font the lock does not name; Typst would load it`);
      }
    }
  }
  return problems;
}

/** Check the installed Typst binary against `figures/lock.json`. */
export async function binaryFindings(root: string, lock: FigureLock, key: string = platformKey()): Promise<string[]> {
  const entry = lock.typst?.platforms?.[key];
  if (!entry) {
    return [`no Typst binary is locked for this platform (${key}); locked: ${Object.keys(lock.typst?.platforms ?? {}).join(', ')}`];
  }
  const path = join(root, BINARY);
  if (!existsSync(path)) return [`the Typst binary ${BINARY} is missing — run manifold figures bootstrap (or pnpm run figures:bootstrap)`];
  const digest = sha256(await readFile(path));
  if (digest !== entry.binarySha256) {
    return [
      `the Typst binary ${BINARY} has SHA-256 ${digest}, not the locked ${entry.binarySha256} for typst ${lock.typst?.version} on ${key} — run manifold figures bootstrap (or pnpm run figures:bootstrap)`,
    ];
  }
  return [];
}

function runProcess(
  command: string,
  args: readonly string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<{ ok: boolean; code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(command, [...args], { maxBuffer: 64 * 1024 * 1024, ...options }, (error, stdout, stderr) => {
      const code = error && typeof (error as NodeJS.ErrnoException).code === 'number' ? Number((error as NodeJS.ErrnoException).code) : error ? null : 0;
      done({ ok: !error, code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

export type BootstrapOptions = {
  readonly root: string;
  readonly lock?: FigureLock;
  readonly key?: string;
  readonly fetchBytes?: (url: string) => Promise<Uint8Array>;
  readonly log?: (line: string) => void;
};

/** Download and checksum-verify the locked Typst binary into `<root>/figures/.bin/typst`. */
export async function bootstrap({
  root,
  lock: suppliedLock,
  key = platformKey(),
  fetchBytes = download,
  log = () => {},
}: BootstrapOptions): Promise<{ installed: boolean; sha256: string }> {
  const lock = suppliedLock ?? (await readLock(root));
  const entry = lock.typst?.platforms?.[key];
  if (!entry) throw new Error(`no Typst binary is locked for this platform (${key}); locked: ${Object.keys(lock.typst?.platforms ?? {}).join(', ')}`);
  const target = join(root, BINARY);
  if (existsSync(target) && sha256(await readFile(target)) === entry.binarySha256) {
    log(`typst ${lock.typst?.version} (${key}) is already installed at ${BINARY}, SHA-256 ${entry.binarySha256}`);
    return { installed: false, sha256: entry.binarySha256 };
  }
  const binDir = join(root, FIGURES, '.bin');
  await mkdir(binDir, { recursive: true });
  const work = await mkdtemp(join(binDir, '.download-'));
  try {
    log(`downloading ${entry.url}`);
    const archive = await fetchBytes(entry.url);
    const archiveDigest = sha256(archive);
    if (archiveDigest !== entry.archiveSha256) {
      throw new Error(`refusing ${entry.url}: its SHA-256 is ${archiveDigest}, the lock says ${entry.archiveSha256}`);
    }
    const archivePath = join(work, 'archive.tar.xz');
    await writeFile(archivePath, archive);
    const extract = await runProcess('tar', ['-xJf', archivePath, '-C', work, entry.member]);
    if (!extract.ok) throw new Error(`cannot extract ${entry.member} from ${entry.url}:\n${extract.stderr}`);
    const extracted = join(work, ...entry.member.split('/'));
    const stat = await lstat(extracted);
    if (!stat.isFile()) throw new Error(`${entry.member} in ${entry.url} is not a regular file`);
    const binaryDigest = sha256(await readFile(extracted));
    if (binaryDigest !== entry.binarySha256) {
      throw new Error(`refusing ${entry.member} from ${entry.url}: its SHA-256 is ${binaryDigest}, the lock says ${entry.binarySha256}`);
    }
    await chmod(extracted, 0o755);
    await rename(extracted, target);
    log(`installed typst ${lock.typst?.version} (${key}) at ${BINARY}, SHA-256 ${binaryDigest}`);
    return { installed: true, sha256: binaryDigest };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Isolated offline compile environment: strips `TYPST_*` and forces every proxy to `OFFLINE_PROXY`. */
export function compileEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined || /^TYPST_/i.test(key) || /^(https?|all|no)_proxy$/i.test(key)) continue;
    out[key] = value;
  }
  for (const key of ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'https_proxy', 'http_proxy', 'all_proxy']) out[key] = OFFLINE_PROXY;
  return out;
}

export async function compileFigure({
  root,
  source,
  env = process.env,
}: {
  root: string;
  source: string;
  env?: NodeJS.ProcessEnv;
}): Promise<{ svg: string; deps: string[] }> {
  const work = await mkdtemp(join(tmpdir(), 'manifold-figure-'));
  try {
    const out = join(work, 'out.svg');
    const depsFile = join(work, 'deps.json');
    const result = await runProcess(
      join(root, BINARY),
      ['compile', ...TYPST_FLAGS, '--deps', depsFile, '--deps-format', 'json', source, out],
      { cwd: root, env: compileEnv(env) },
    );
    const diagnostics = `${result.stdout}${result.stderr}`.trim();
    if (!result.ok) throw new Error(`typst compile ${source} failed:\n${diagnostics}`);
    if (/\bwarning\b/i.test(diagnostics)) throw new Error(`typst compile ${source} reported warnings, which the build refuses:\n${diagnostics}`);
    const { inputs } = JSON.parse(await readFile(depsFile, 'utf8')) as { inputs: string[] };
    const deps = inputs.map((p) => (isAbsolute(p) ? relative(root, p) : p).split(sep).join('/')).sort();
    return { svg: await readFile(out, 'utf8'), deps };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Shape findings for `figures/figures.json`. */
export function specFindings(spec: FigureSpec | undefined): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  const kinds: readonly string[] = FIGURE_KINDS;
  for (const f of spec?.figures ?? []) {
    if (!/^[a-z][a-z0-9-]*$/.test(f.name ?? '')) problems.push(`figure name ${JSON.stringify(f.name)} is not a lowercase slug`);
    if (names.has(f.name)) problems.push(`figure ${f.name} is listed twice`);
    names.add(f.name);
    if (!kinds.includes(f.kind)) problems.push(`figure ${f.name}: kind ${JSON.stringify(f.kind)} is not one of ${FIGURE_KINDS.join(', ')}`);
    if (f.source !== `figures/${f.name}.typ`) problems.push(`figure ${f.name}: source must be figures/${f.name}.typ`);
    if (f.output !== `public/diagrams/${f.name}.svg`) problems.push(`figure ${f.name}: output must be public/diagrams/${f.name}.svg`);
  }
  if ((spec?.figures ?? []).length === 0) problems.push('figures/figures.json lists no figure');
  return problems;
}

export type BuildFiguresOptions = {
  readonly root: string;
  readonly raw?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly log?: (line: string) => void;
  /** Optional explicit local normalizer path (legacy compatibility). Defaults to packaged normalizer. */
  readonly normalizerPath?: string;
};

/**
 * Compile, flatten, and scan every figure offline, then atomically write each
 * output SVG and `diagrams/provenance.json` bound to the executing packaged normalizer.
 */
async function atomicWriteFile(path: string, content: string | Uint8Array): Promise<void> {
  const dir = join(path, '..');
  await mkdir(dir, { recursive: true });
  const staging = await mkdtemp(join(dir, '.manifold-atomic-'));
  const staged = join(staging, 'payload');
  try {
    await writeFile(staged, content);
    await rename(staged, path);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function buildFigures({
  root,
  raw,
  env = process.env,
  log = () => {},
  normalizerPath,
}: BuildFiguresOptions): Promise<{ typst: Record<string, unknown>; outputs: string[] }> {
  const lock = await readLock(root);
  const preflight = [...(await inputFindings(root, lock)), ...(await binaryFindings(root, lock))];
  if (preflight.length > 0) throw new Error(`the figure inputs are not the locked ones:\n${preflight.map((p) => `  ${p}`).join('\n')}`);
  const spec = JSON.parse(await readFile(join(root, FIGURES_SPEC), 'utf8')) as FigureSpec;
  const specProblems = specFindings(spec);
  if (specProblems.length > 0) throw new Error(`${FIGURES_SPEC}:\n${specProblems.map((p) => `  ${p}`).join('\n')}`);

  let activeFlatten: (svg: string) => { svg: string } = flattenSvg;
  let normalizer: { id: string; sha256: string } | { path: string; sha256: string };
  if (normalizerPath !== undefined) {
    const absNormalizer = resolve(root, normalizerPath);
    const normalizerFileBytes = await readFile(absNormalizer);
    const normalizerDigest = sha256(normalizerFileBytes);
    const loaded = (await import(`${pathToFileURL(absNormalizer).href}?sha256=${normalizerDigest}`)) as { flattenSvg?: unknown };
    if (typeof loaded.flattenSvg !== 'function') {
      throw new Error(`custom normalizer ${normalizerPath} must export a flattenSvg(svg) function`);
    }
    activeFlatten = loaded.flattenSvg as (svg: string) => { svg: string };
    normalizer = { path: normalizerPath, sha256: normalizerDigest };
  } else {
    normalizer = { id: PACKAGED_NORMALIZER_ID, sha256: sha256(packagedNormalizerBytes()) };
  }

  const built: { figure: FigureSpecEntry; svg: string; inputs: string[] }[] = [];
  const lockedTrees = (lock.packages ?? []).map((p) => `${packageDir(p)}/`);
  for (const figure of spec.figures ?? []) {
    const { svg: compiled, deps } = await compileFigure({ root, source: figure.source, env });
    const inputs: string[] = [];
    for (const dep of deps) {
      if (dep.startsWith(`${FIGURES}/packages/`)) {
        if (!lockedTrees.some((tree) => dep.startsWith(tree))) throw new Error(`${figure.source} read ${dep}, which is not inside a locked package`);
      } else if (dep.startsWith(`${FIGURES}/`) && !dep.startsWith(`${FIGURES}/.bin/`) && !dep.includes('..')) {
        inputs.push(dep);
      } else {
        throw new Error(`${figure.source} read ${dep}, which is outside the figure inputs`);
      }
    }
    if (!inputs.includes(figure.source)) throw new Error(`${figure.source}: the compiler did not report reading its own source`);
    if (raw) {
      await mkdir(raw, { recursive: true });
      await writeFile(join(raw, `${figure.name}.svg`), compiled);
    }
    let flat: string;
    try {
      const flattened = activeFlatten(compiled);
      if (!flattened || typeof flattened.svg !== 'string') {
        throw new Error('flattenSvg did not return { svg: string }');
      }
      flat = flattened.svg;
    } catch (error) {
      throw new Error(`${figure.source}: the flattener refused the compiled SVG: ${(error as Error).message}`);
    }
    const findings = svgAssetFindings(flat);
    if (findings.length > 0) {
      throw new Error(`${figure.source}: the flattened SVG is outside the inert subset:\n${findings.map((p) => `  ${p}`).join('\n')}`);
    }
    built.push({ figure, svg: flat, inputs });
    log(`  ${figure.name} (${figure.kind}): ${figure.output}, ${flat.length} bytes`);
  }

  const key = platformKey();

  const figuresOut: Record<string, unknown>[] = [];
  const typst = {
    '//':
      'Written by manifold figures build for the Typst figures in figures/figures.json. Do not edit by hand: rebuild offline. manifold figures check and manifold verify hold every digest here to the committed sources, theme, packaged normalizer, lock and outputs.',
    generator: {
      name: 'typst',
      version: lock.typst?.version,
      platform: key,
      binarySha256: lock.typst?.platforms?.[key]?.binarySha256,
      flags: TYPST_FLAGS,
      offline: OFFLINE_PROXY,
    },
    packages: (lock.packages ?? []).map((p) => ({ id: `@${p.namespace}/${p.name}:${p.version}`, treeSha256: p.treeSha256 })),
    fonts: (lock.fonts ?? []).map((f) => ({ file: f.file, sha256: f.sha256 })),
    theme: { path: THEME, sha256: sha256(await readFile(join(root, THEME))) },
    normalizer,
    figures: figuresOut,
  };
  for (const { figure, svg, inputs } of built) {
    const recorded: { path: string; sha256: string }[] = [];
    for (const path of inputs) recorded.push({ path, sha256: sha256(await readFile(join(root, path))) });
    figuresOut.push({
      name: figure.name,
      kind: figure.kind,
      source: figure.source,
      sourceSha256: sha256(await readFile(join(root, figure.source))),
      inputs: recorded,
      output: figure.output,
      outputSha256: sha256(svg),
    });
  }
  for (const { figure, svg } of built) {
    await atomicWriteFile(join(root, figure.output), svg);
  }
  await atomicWriteFile(join(root, PROVENANCE), `${JSON.stringify({ typst }, null, 2)}\n`);
  log(`wrote ${built.length} figure(s) and ${PROVENANCE}`);
  return { typst, outputs: built.map(({ figure }) => figure.output) };
}

/** Offline staleness check over committed figure inputs, outputs, and packaged normalizer. */
export async function provenanceCheck(root: string, options: { normalizerPath?: string } = {}): Promise<Finding[]> {
  const findings: Finding[] = [];
  const readJson = async (path: string) => (existsSync(resolve(root, path)) ? JSON.parse(await readFile(resolve(root, path), 'utf8')) : undefined);
  const read = (path: string): Buffer | undefined => (existsSync(resolve(root, path)) ? readFileSync(resolve(root, path)) : undefined);

  const lock = (await readJson(LOCK)) as FigureLock | undefined;
  if (!lock) {
    findings.push({ guideline: 'Diagrams (provenance)', where: LOCK, detail: 'is missing' });
  } else {
    for (const problem of lockFindings(lock)) {
      findings.push({ guideline: 'Diagrams (provenance)', where: LOCK, detail: problem });
    }
  }

  const spec = (await readJson(FIGURES_SPEC)) as FigureSpec | undefined;
  if (!spec) {
    findings.push({ guideline: 'Diagrams (provenance)', where: FIGURES_SPEC, detail: 'is missing' });
  } else {
    for (const problem of specFindings(spec)) {
      findings.push({ guideline: 'Diagrams (provenance)', where: FIGURES_SPEC, detail: problem });
    }
  }

  const provDoc = (await readJson(PROVENANCE)) as { typst?: Record<string, unknown> } | undefined;
  if (!provDoc?.typst) {
    findings.push({
      guideline: 'Diagrams (provenance)',
      where: PROVENANCE,
      detail: 'is missing or has no typst section — run manifold figures build (or pnpm run figures:build)',
    });
  }

  if (findings.length > 0) return findings;

  return typstProvenanceFindings({
    spec,
    lock: lock!,
    provenance: provDoc!.typst,
    read,
    emitted: (path) => read(`public/${path}`),
    normalizerPath: options.normalizerPath,
  });
}

export type FiguresCommand = 'bootstrap' | 'verify' | 'build' | 'check';

export type RunFiguresOptions = {
  readonly root: string;
  readonly raw?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly log?: (line: string) => void;
  readonly normalizerPath?: string;
};

/** Programmatic entrypoint matching `manifold figures <bootstrap|verify|build|check>`. */
export async function runFigures(command: FiguresCommand, options: RunFiguresOptions): Promise<void> {
  const { root, raw, env = process.env, log = () => {}, normalizerPath } = options;
  const fail = (problems: readonly string[]): never => {
    throw new Error(`${problems.length} problem(s):\n${problems.map((p) => `  ${p}`).join('\n')}`);
  };
  if (command === 'bootstrap') {
    await bootstrap({ root, log });
    return;
  }
  if (command === 'verify') {
    const lock = await readLock(root);
    const problems = [...(await inputFindings(root, lock)), ...(await binaryFindings(root, lock))];
    if (problems.length > 0) fail(problems);
    log(
      `inputs match ${LOCK}: typst ${lock.typst?.version}, ${(lock.packages ?? []).length} packages, ${(lock.fonts ?? []).length} fonts, ${(lock.notices ?? []).length} notices`,
    );
    return;
  }
  if (command === 'build') {
    log(`building ${FIGURES_SPEC} offline with typst`);
    await buildFigures({ root, raw, env, log, normalizerPath });
    return;
  }
  if (command === 'check') {
    const findings = await provenanceCheck(root, { normalizerPath });
    if (findings.length > 0) fail(findings.map((f) => `${f.where}: ${f.detail}`));
    log(`${PROVENANCE} is current for every figure in ${FIGURES_SPEC}`);
    return;
  }
  throw new Error('usage: manifold figures bootstrap | verify | build [--raw <dir>] | check');
}
