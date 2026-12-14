/**
 * Check the formal models, and check that they and their prose were edited
 * together.
 *
 * Two halves, and both matter:
 *
 *   1. **Model check.** Run TLC over every `specs/*.cfg`. A model nobody runs
 *      is a document with unusual punctuation. Then run every
 *      `specs/mutants/<Module>.<label>.cfg` and require it to FAIL, with the
 *      property its `\* expect-violation: <Name>` line names. A mutant is the
 *      model with a known defect switched back on; a property that stays green
 *      against it is not checking what it claims to.
 *
 *   2. **Pairing.** A spec and the prose it governs are a consolidated pair. If
 *      one side of a pair changes and the other does not, the reader ends up
 *      with two authorities and no way to choose — which is exactly the failure
 *      that made the publication protocol a model in the first place. So a
 *      merge request that edits one side must edit the other, or say in the
 *      changed side why the edit is partner-neutral.
 *
 * The pairing half has a static part and a diff part. The **static** part runs
 * always: every spec declares its paired prose, that file must exist, and it
 * must back-reference the spec. The **diff** part needs a merge-request diff
 * base and runs where one exists. Splitting it this way is deliberate — a check
 * whose only mode is "compare against a base" silently becomes a no-op wherever
 * the base cannot be found, and a check that cannot fail is worse than no check
 * because it reports success.
 *
 * Escape hatch: a `spec-internal:` or `prose-internal:` marker in the changed
 * file declares the edit partner-neutral and says why. It is deliberately a
 * sentence a reviewer reads, not a flag.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const SPECS_DIR = join(REPO_ROOT, 'specs');
const MUTANTS_DIR = join(SPECS_DIR, 'mutants');
const JAR = join(REPO_ROOT, 'tools', 'tla', 'tla2tools.jar');

const PAIRED_PROSE = /^\\\* paired-prose:\s*(\S+)\s*$/m;
const EXPECT_VIOLATION = /^\\\* expect-violation:\s*(\w+)\s*$/m;
const PARTNER_NEUTRAL = /\b(spec-internal|prose-internal):/;

const problems = [];
const note = (message) => process.stdout.write(`  ${message}\n`);

function git(args, { allowFailure = false } = {}) {
  try {
    return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  } catch (error) {
    if (allowFailure) return null;
    throw error;
  }
}

// ---------------------------------------------------------------------------
// 1. Model check.
// ---------------------------------------------------------------------------

function ensureJar() {
  const installer = join(REPO_ROOT, 'tools', 'tla', 'install.sh');
  execFileSync('bash', [installer], { cwd: REPO_ROOT, stdio: 'inherit' });
  if (!existsSync(JAR)) throw new Error(`${JAR} is still absent after running the installer`);
}

function tlc(module, config) {
  return execFileSync(
    'java',
    ['-XX:+UseParallelGC', '-cp', JAR, 'tlc2.TLC', '-config', config, '-workers', 'auto', `${module}.tla`],
    { cwd: SPECS_DIR, encoding: 'utf8' },
  );
}

function modelCheck(specs) {
  for (const module of specs) {
    process.stdout.write(`  TLC ${module} ... `);
    try {
      const output = tlc(module, `${module}.cfg`);
      // TLC exits 0 on success; the phrase is asserted too, so a future exit-code
      // change cannot turn this into a check that passes on anything.
      if (!output.includes('Model checking completed. No error has been found.')) {
        problems.push(`${module}: TLC exited 0 but did not report a clean model check`);
        process.stdout.write('UNCLEAR\n');
        continue;
      }
      const states = /(\d+) distinct states found/.exec(output)?.[1] ?? '?';
      process.stdout.write(`ok (${states} distinct states)\n`);
    } catch (error) {
      process.stdout.write('FAILED\n');
      const output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
      const firstError = /Error: .*/.exec(output)?.[0] ?? error.message;
      problems.push(`${module}: ${firstError}`);
    }
  }
}

/**
 * Every mutant must be caught, by the property it names.
 *
 * A mutant that checks clean is a failure: the property meant to discriminate
 * the defect has gone vacuous. So is one that fails for a DIFFERENT reason — a
 * deadlock, a parse error, another invariant tripping first — because then the
 * named property was never shown to catch anything.
 */
async function mutationCheck(specs) {
  if (!existsSync(MUTANTS_DIR)) return;
  const mutants = readdirSync(MUTANTS_DIR)
    .filter((name) => name.endsWith('.cfg'))
    .sort();
  for (const file of mutants) {
    const path = join('specs', 'mutants', file);
    const module = file.split('.')[0];
    process.stdout.write(`  TLC mutant ${file} ... `);
    if (!specs.includes(module)) {
      process.stdout.write('FAILED\n');
      problems.push(`${path} names module ${module}, which has no specs/${module}.cfg`);
      continue;
    }
    const expected = EXPECT_VIOLATION.exec(await readFile(join(REPO_ROOT, path), 'utf8'))?.[1];
    if (!expected) {
      process.stdout.write('FAILED\n');
      problems.push(`${path} declares no \`\\* expect-violation: <Property>\` line, so nothing says what must catch it`);
      continue;
    }
    let output;
    try {
      tlc(module, join('mutants', file));
      process.stdout.write('NOT CAUGHT\n');
      problems.push(`${path}: TLC found no error, so ${expected} no longer discriminates the defect this mutant restores`);
      continue;
    } catch (error) {
      output = `${error.stdout ?? ''}${error.stderr ?? ''}`;
    }
    // TLC names the property in "Error: Invariant X is violated." and "Error:
    // Action property X is violated." The FIRST error must be that one.
    const firstError = /^Error: .*$/m.exec(output)?.[0] ?? '(no Error line)';
    if (!new RegExp(`\\b${expected} is violated`).test(firstError)) {
      process.stdout.write('WRONG FAILURE\n');
      problems.push(`${path}: expected ${expected} to be violated, but TLC reported: ${firstError}`);
      continue;
    }
    process.stdout.write(`caught (${expected} violated)\n`);
  }
}

// ---------------------------------------------------------------------------
// 2. Pairing — static half.
// ---------------------------------------------------------------------------

async function checkPairsExist(specs) {
  const pairs = new Map();
  for (const module of specs) {
    const specPath = join('specs', `${module}.tla`);
    const source = await readFile(join(REPO_ROOT, specPath), 'utf8');
    const declared = PAIRED_PROSE.exec(source)?.[1];
    if (!declared) {
      problems.push(`${specPath} declares no paired prose (add a \`\\* paired-prose: <path>\` line)`);
      continue;
    }
    const [prosePath] = declared.split('#');
    if (!existsSync(join(REPO_ROOT, prosePath))) {
      problems.push(`${specPath} names paired prose ${prosePath}, which does not exist`);
      continue;
    }
    const prose = await readFile(join(REPO_ROOT, prosePath), 'utf8');
    if (!prose.includes(`specs/${module}.tla`)) {
      problems.push(`${prosePath} is paired with ${specPath} but never names it — the back-reference is what makes the pair findable from the prose side`);
    }
    pairs.set(specPath, prosePath);
    note(`pair ${specPath} <-> ${prosePath}`);
  }
  return pairs;
}

// ---------------------------------------------------------------------------
// 3. Pairing — diff half.
// ---------------------------------------------------------------------------

function diffBase() {
  // A merge-request pipeline is told its base directly.
  const fromCi = process.env.CI_MERGE_REQUEST_DIFF_BASE_SHA;
  if (fromCi) return { base: fromCi, source: 'CI_MERGE_REQUEST_DIFF_BASE_SHA' };
  // Locally, the merge base with the default branch is the same question.
  for (const ref of ['origin/main', 'main']) {
    const base = git(['merge-base', ref, 'HEAD'], { allowFailure: true });
    if (base) return { base, source: `merge-base ${ref} HEAD` };
  }
  return null;
}

async function checkPairsMovedTogether(pairs) {
  const found = diffBase();
  if (!found) {
    note('no merge-request diff base available — the pairing *diff* check does not apply here');
    return;
  }
  // A named base that git cannot reach is a *failure*, never a quiet pass. On a
  // shallow CI clone the base commit is often absent, and treating that as "no
  // files changed" would turn this into a check that reports success on
  // everything — the exact shape of defect this whole file exists to prevent.
  // The pipeline sets GIT_DEPTH: 0 so the base is always fetchable.
  const diff = git(['diff', '--name-only', `${found.base}...HEAD`], { allowFailure: true });
  if (diff === null) {
    problems.push(
      `the diff base ${found.base} (${found.source}) is not reachable from this checkout — probably a shallow ` +
        'clone. Fetch it (the pipeline sets GIT_DEPTH: 0) rather than letting the pairing check pass by seeing nothing.',
    );
    return;
  }
  const changed = new Set(diff.split('\n').filter(Boolean));
  note(`diff base: ${found.base.slice(0, 12)} (${found.source}), ${changed.size} changed file(s)`);

  for (const [specPath, prosePath] of pairs) {
    const specChanged = changed.has(specPath);
    const proseChanged = changed.has(prosePath);
    if (specChanged === proseChanged) continue;

    const changedPath = specChanged ? specPath : prosePath;
    const partnerPath = specChanged ? prosePath : specPath;
    const added = git(['diff', `${found.base}...HEAD`, '--', changedPath], { allowFailure: true }) ?? '';
    const declaredNeutral = added
      .split('\n')
      .filter((line) => line.startsWith('+'))
      .some((line) => PARTNER_NEUTRAL.test(line));

    if (declaredNeutral) {
      note(`${changedPath} changed without ${partnerPath}, declared partner-neutral`);
      continue;
    }
    problems.push(
      `${changedPath} changed but ${partnerPath} did not — they are a consolidated pair. ` +
        'Edit the partner, or add a `spec-internal:` / `prose-internal:` line to the changed side saying why the edit is partner-neutral.',
    );
  }
}

// ---------------------------------------------------------------------------

async function main() {
  if (!existsSync(SPECS_DIR)) {
    problems.push('specs/ does not exist');
    return;
  }
  const specs = readdirSync(SPECS_DIR)
    .filter((name) => name.endsWith('.cfg'))
    .map((name) => basename(name, '.cfg'))
    .sort();

  if (specs.length === 0) {
    problems.push('specs/ contains no *.cfg, so nothing would be model-checked');
    return;
  }

  process.stdout.write(`Model checking ${specs.length} spec(s)\n`);
  ensureJar();
  modelCheck(specs);
  await mutationCheck(specs);

  process.stdout.write('\nSpec/prose pairing\n');
  const pairs = await checkPairsExist(specs);
  await checkPairsMovedTogether(pairs);
}

main()
  .then(() => {
    process.stdout.write('\n');
    if (problems.length > 0) {
      process.stderr.write(`check:specs — ${problems.length} problem(s):\n`);
      for (const problem of problems) process.stderr.write(`  ✗ ${problem}\n`);
      process.exitCode = 1;
      return;
    }
    process.stdout.write('✓ every model checks clean and every spec/prose pair is intact.\n');
  })
  .catch((error) => {
    process.stderr.write(`check:specs failed: ${error?.stack ?? error}\n`);
    process.exitCode = 1;
  });
