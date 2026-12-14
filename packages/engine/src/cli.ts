#!/usr/bin/env node
/**
 * The `manifold` CLI entrypoint (`bin.manifold` -> `./dist/cli.js`).
 *
 * Imports ONLY Node built-ins at top level and lazily imports subcommands so
 * lightweight or bootstrap commands never eagerly pull third-party dependencies.
 *
 * Exit codes:
 *   0  clean / --help / --version
 *   1  verification findings or figure command failure
 *   2  usage error, unknown subcommand, or missing/invalid verify config
 */
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function packageVersion(): string {
  const manifestPath = fileURLToPath(new URL('../package.json', import.meta.url));
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { version?: string };
  return manifest.version ?? '0.0.0';
}

const HELP = `manifold — CLI tooling for @maquinista-dev/manifold

Usage:
  manifold init <dir> --archive <path.tgz> [--theme ledger|harbor|custom] [--title <name>] [--site <origin>] [--base <prefix>] [--math] [--absolute-archive] [--force]
  manifold upgrade <archive.tgz> [--root <dir>] [--sha256 <hex>] [--integrity <sha512-...>] [--absolute-archive] [--dry-run] [--no-resolve] [--keep-on-error]
  manifold verify [--config <path>] [--dist <dir>] [--root <dir>]
  manifold figures <bootstrap|verify|build|check> [--root <dir>] [--raw <dir>]
  manifold --help | --version

Exit codes:
  0  Clean verification or command succeeded
  1  Verification findings or command failure
  2  Usage error or missing/invalid verify configuration
`;

function takeFlag(args: string[], flag: string): boolean {
  const index = args.indexOf(flag);
  if (index === -1) return false;
  args.splice(index, 1);
  return true;
}

function takeOption(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) {
    throw new CliUsageError(`option ${flag} requires a value`);
  }
  args.splice(index, 2);
  return value;
}

class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

async function runVerify(rawArgs: readonly string[]): Promise<number> {
  const args = [...rawArgs];
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(
      'Usage: manifold verify [--config <path>] [--dist <dir>] [--root <dir>]\n\n' +
        'Loads manifold.verify.{ts,mts,mjs,js} (or --config) and verifies dist/.\n',
    );
    return 0;
  }
  const root = resolve(takeOption(args, '--root') ?? process.cwd());
  const configPath = takeOption(args, '--config');
  const distDir = takeOption(args, '--dist');
  if (args.length > 0) throw new CliUsageError(`unexpected argument(s) for verify: ${args.join(' ')}`);

  const { VerifyConfigError, loadVerifyConfig, verifyDocumentSite } = await import('./tools/verify-site.js');
  try {
    const { config } = await loadVerifyConfig({ root, configPath });
    const { findings, summary } = await verifyDocumentSite(config, { root, distDir });
    if (findings.length > 0) {
      process.stderr.write(`${findings.length} conformance finding(s):\n`);
      for (const f of findings) process.stderr.write(`  [${f.guideline}] ${f.where}: ${f.detail}\n`);
      return 1;
    }
    process.stdout.write(
      `conformance: ${summary.published} published documents, ${summary.drafts} draft(s) absent, ` +
        `${summary.references} references resolved, ${summary.files} files checked\n`,
    );
    return 0;
  } catch (error) {
    if (error instanceof VerifyConfigError) {
      process.stderr.write(`manifold verify: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

async function runFiguresCommand(rawArgs: readonly string[]): Promise<number> {
  const args = [...rawArgs];
  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    process.stdout.write(
      'Usage: manifold figures <bootstrap|verify|build|check> [--root <dir>] [--raw <dir>]\n',
    );
    return 0;
  }
  const sub = args.shift()!;
  if (sub !== 'bootstrap' && sub !== 'verify' && sub !== 'build' && sub !== 'check') {
    throw new CliUsageError(`unknown figures subcommand "${sub}" (expected bootstrap, verify, build, or check)`);
  }
  const root = resolve(takeOption(args, '--root') ?? process.cwd());
  const raw = takeOption(args, '--raw');
  const normalizerPath = takeOption(args, '--normalizer');
  if (args.length > 0) throw new CliUsageError(`unexpected argument(s) for figures ${sub}: ${args.join(' ')}`);

  const { runFigures } = await import('./tools/figures.js');
  await runFigures(sub, {
    root,
    raw: raw ? resolve(root, raw) : undefined,
    normalizerPath,
    log: (line) => process.stdout.write(`${line}\n`),
  });
  return 0;
}

async function runInitCommand(rawArgs: readonly string[]): Promise<number> {
  const args = [...rawArgs];
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    process.stdout.write(
      'Usage: manifold init <dir> --archive <path.tgz> [--theme ledger|harbor|custom] [--title <name>] [--site <origin>] [--base <prefix>] [--math] [--absolute-archive] [--force]\n\n' +
        'Scaffolds a ready-to-install documentation site using Node built-ins only.\n',
    );
    return 0;
  }
  const archive = takeOption(args, '--archive');
  const theme = takeOption(args, '--theme');
  const title = takeOption(args, '--title');
  const site = takeOption(args, '--site');
  const base = takeOption(args, '--base');
  const math = takeFlag(args, '--math');
  const absoluteArchive = takeFlag(args, '--absolute-archive');
  const force = takeFlag(args, '--force');

  const unknownFlags = args.filter((arg) => arg.startsWith('-'));
  if (unknownFlags.length > 0) {
    throw new CliUsageError(`unknown option(s) for init: ${unknownFlags.join(' ')}`);
  }
  if (args.length !== 1) {
    throw new CliUsageError(`manifold init expects exactly one target directory, got ${args.length}`);
  }
  const targetDir = args[0]!;
  if (theme !== undefined && theme !== 'ledger' && theme !== 'harbor' && theme !== 'custom') {
    throw new CliUsageError(`invalid --theme ${JSON.stringify(theme)} (expected ledger, harbor, or custom)`);
  }

  const { initSite } = await import('./tools/init.js');
  const result = await initSite({
    dir: targetDir,
    archive,
    absoluteArchive,
    theme,
    title,
    site,
    base,
    math,
    force,
  });
  process.stdout.write(
    `initialized ${result.dir} (theme=${result.theme}, site=${result.site}, base=${result.base}, ` +
      `manifold=${result.manifoldLocator}, files=${result.files.length})\n`,
  );
  return 0;
}

async function runUpgradeCommand(rawArgs: readonly string[]): Promise<number> {
  const args = [...rawArgs];
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    process.stdout.write(
      'Usage: manifold upgrade <archive.tgz> [--root <dir>] [--sha256 <hex>] [--integrity <sha512-...>] [--absolute-archive] [--dry-run] [--no-resolve] [--keep-on-error]\n\n' +
        'Verifies a candidate release archive, updates pins from consumer-pins.json, validates pnpm-lock.yaml and SHA-512 binding, and rolls back on failure.\n',
    );
    return 0;
  }
  if (args.includes('--spec') || args.some((arg) => arg.startsWith('--spec='))) {
    throw new CliUsageError('unverifiable --spec override is not supported; pass a verified candidate .tgz archive path');
  }
  const root = resolve(takeOption(args, '--root') ?? process.cwd());
  const sha256 = takeOption(args, '--sha256');
  const integrity = takeOption(args, '--integrity');
  const absoluteArchive = takeFlag(args, '--absolute-archive');
  const dryRun = takeFlag(args, '--dry-run');
  const noResolve = takeFlag(args, '--no-resolve');
  const keepOnError = takeFlag(args, '--keep-on-error');

  const unknownFlags = args.filter((arg) => arg.startsWith('-'));
  if (unknownFlags.length > 0) {
    throw new CliUsageError(`unknown option(s) for upgrade: ${unknownFlags.join(' ')}`);
  }
  if (args.length !== 1) {
    throw new CliUsageError(`manifold upgrade expects exactly one candidate archive path, got ${args.length}`);
  }
  const archive = args[0]!;

  const { upgradeSite } = await import('./tools/upgrade.js');
  const result = await upgradeSite({
    root,
    archive,
    sha256,
    integrity,
    absoluteArchive,
    dryRun,
    noResolve,
    keepOnError,
  });
  const modeLabel = result.dryRun ? 'dry-run' : result.resolved ? 'upgraded and verified' : 'upgraded (no-resolve)';
  process.stdout.write(
    `manifold upgrade (${modeLabel}): @maquinista-dev/manifold@${result.manifoldVersion} (${result.manifoldLocator})\n` +
      `  verified via: ${result.digestSources.join(', ')}\n` +
      `  sha256: ${result.sha256}\n` +
      `  integrity: ${result.integrity}\n`,
  );
  if (result.changes.length === 0) {
    process.stdout.write('  changes: none (already up to date)\n');
  } else {
    for (const change of result.changes) {
      process.stdout.write(
        `  ${change.field}.${change.name}: ${change.from ?? '(added)'} -> ${change.to} (${change.reason})\n`,
      );
    }
  }
  return 0;
}

export async function runCli(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(HELP);
    return 0;
  }
  if (command === '--version' || command === '-v') {
    process.stdout.write(`${packageVersion()}\n`);
    return 0;
  }
  try {
    if (command === 'init') return await runInitCommand(rest);
    if (command === 'upgrade') return await runUpgradeCommand(rest);
    if (command === 'verify') return await runVerify(rest);
    if (command === 'figures') return await runFiguresCommand(rest);
    throw new CliUsageError(`unknown command "${command}"`);
  } catch (error) {
    if (error instanceof CliUsageError) {
      process.stderr.write(`manifold: ${error.message}\n\n${HELP}`);
      return 2;
    }
    process.stderr.write(`manifold ${command}: ${(error as Error)?.message ?? String(error)}\n`);
    return 1;
  }
}

function isMainEntry(argv1: string | undefined): boolean {
  if (!argv1) return false;
  const selfPath = fileURLToPath(import.meta.url);
  try {
    return realpathSync(argv1) === realpathSync(selfPath);
  } catch {
    return resolve(argv1) === resolve(selfPath);
  }
}

if (isMainEntry(process.argv[1])) {
  runCli(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      process.stderr.write(`manifold: ${(error as Error)?.stack ?? String(error)}\n`);
      process.exitCode = 1;
    });
}
