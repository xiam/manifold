/**
 * The consumer manual's executable half: parse the marked
 * fenced blocks in `docs/manual/*.md`, validate them, materialize the
 * tutorial's files, and check the illustrative CI recipe.
 *
 * Pure apart from reading files: nothing here installs, builds or runs a
 * command. `scripts/check-guide.mjs` drives the result through the
 * packed-consumer runner (`scripts/lib/packed-consumer.mjs`), and
 * `scripts/test/guide.test.mjs` holds every rule below to a table of inputs.
 *
 * ## The marker grammar
 *
 * A marker is a one-line HTML comment on the line **directly above** a fenced
 * block. Markdown renderers hide HTML comments, so a reader
 * sees an ordinary code block.
 *
 *   <!-- manual:file path="package.json" -->        the block IS that tutorial file
 *   <!-- manual:include from="examples/project-site" -->
 *                                                  the block lists files (one per line)
 *                                                  the tutorial copies verbatim from there;
 *                                                  a line ending in "/" is a directory, copied whole
 *   <!-- manual:run id="ci" -->                     the block's lines are commands the gate runs
 *                                                  (init, bootstrap, ci: the tutorial; upgrade,
 *                                                  candidate, retrieve: the upgrading chapter;
 *                                                  figures: the content chapter — see RUN_HOMES)
 *   <!-- manual:commands of="ci" -->                the block's commands must equal run "ci"
 *   <!-- manual:recipe id="github-actions" -->      the illustrative GitHub Actions recipe (YAML)
 *   <!-- manual:excerpt from="path/in/repo" -->     the block appears verbatim in that file
 *   <!-- manual:skip reason="…" -->                 deliberately not executed, and says why
 *
 * One more marker stands alone, without a block:
 *
 *   <!-- manual:compat version="0.2.0" -->          the package version the manual is pinned to
 *
 * ## The one rule that closes the class
 *
 * **Every fenced block in a strict manual file carries a marker.** A block the
 * gate does not execute or compare must say so (`skip`, with a reason), so a
 * reader can tell an exercised command from an illustration, and a new block
 * cannot silently join the manual unexamined. `file` and `include` are
 * tutorial-only: they are legal in the tutorial file and nowhere else. A `run`
 * block is legal only in its id's home: the tutorial, except the two
 * sequences that start from a state the tutorial never reaches — a manifest
 * whose manifold pin has moved, and a project with nothing installed — which
 * live in the upgrading chapter.
 *
 * The fence reader below is deliberately small, so it is **cross-checked
 * against a CommonMark parser** (`codeBlockAgreement`). In a strict file every
 * code block Markdown renders must be one the reader parsed, at the same line
 * and with the same body, and the reader may parse nothing Markdown does not
 * render as code. A block in a container the reader does not handle (a
 * blockquote, an indented code block) therefore fails loudly instead of
 * escaping the rule above.
 */

import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { fromMarkdown } from 'mdast-util-from-markdown';
import { parseDocument } from 'yaml';
import semver from 'semver';

/** The marker kinds a fenced block may carry. */
export const BLOCK_KINDS = new Set(['file', 'include', 'run', 'commands', 'recipe', 'excerpt', 'skip']);
/** Kinds legal only in the tutorial, because only the tutorial is materialized. `run` is placed by RUN_HOMES. */
export const TUTORIAL_KINDS = new Set(['file', 'include']);
/**
 * The file a `run` id must live in, when it is not the tutorial. `upgrade`
 * runs `manifold upgrade` against a verified candidate archive bundle;
 * `candidate` resolves a moved manifold pin lock-only before installing, from
 * an empty and from a stale install; `retrieve` reads consumer-pins.json out
 * of a tarball without installing anything; `figures`
 * runs the offline Typst figure toolchain.
 */
export const RUN_HOMES = {
  upgrade: 'docs/manual/upgrading.md',
  candidate: 'docs/manual/upgrading.md',
  retrieve: 'docs/manual/upgrading.md',
  figures: 'docs/manual/content.md',
};
/** The attribute each kind requires. */
const REQUIRED_ATTRIBUTE = { file: 'path', include: 'from', run: 'id', commands: 'of', recipe: 'id', excerpt: 'from', skip: 'reason' };

/**
 * The ids check-guide consumes. A marked id outside this set is stale (nothing
 * reads it); one inside it that the manual lacks is missing. Both fail.
 */
export const CONSUMED = {
  run: ['init', 'bootstrap', 'ci', 'upgrade', 'candidate', 'retrieve', 'figures'],
  recipe: ['github-actions'],
  commands: ['ci'],
  file: ['.gitignore', 'tsconfig.json'],
};

const MARKER = /^\s*<!--\s*manual:([a-z-]+)((?:\s+[a-z-]+="[^"]*")*)\s*-->\s*$/;
const ANY_MANUAL_COMMENT = /^\s*<!--\s*manual:/;
const ATTRIBUTE = /([a-z-]+)="([^"]*)"/g;
// A fence may be indented (inside a list item); its body is dedented by the
// fence's own indentation, as CommonMark does.
const FENCE_OPEN = /^( *)(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;

/**
 * @typedef {object} Block
 * @property {string} file        The manual file (repository-relative).
 * @property {number} line        1-based line of the opening fence.
 * @property {string} lang        The info string's first word.
 * @property {string} body        The block's content, newline-terminated.
 * @property {string} [kind]      The marker kind, when marked.
 * @property {Record<string,string>} [attrs]
 */

/**
 * Split one Markdown file into fenced blocks and standalone markers.
 * Returns `problems` for malformed markers rather than throwing, so every
 * problem in the manual is reported in one run.
 */
export function parseManual(text, file) {
  const lines = text.split('\n');
  const blocks = [];
  const markers = [];
  const problems = [];
  let pending; // a marker waiting for its fence on the next line
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const open = FENCE_OPEN.exec(line);
    if (open) {
      const [, indent, fence, lang] = open;
      const close = new RegExp(`^ *${fence[0]}{${fence.length},}\\s*$`);
      const start = i;
      const content = [];
      for (i += 1; i < lines.length && !close.test(lines[i]); i += 1) {
        const raw = lines[i];
        content.push(raw.startsWith(indent) ? raw.slice(indent.length) : raw.trimStart());
      }
      if (i >= lines.length) problems.push(`${file}:${start + 1}: unterminated fenced block`);
      const block = { file, line: start + 1, lang, body: content.length ? `${content.join('\n')}\n` : '' };
      if (pending && pending.line === start) Object.assign(block, { kind: pending.kind, attrs: pending.attrs });
      pending = undefined;
      blocks.push(block);
      continue;
    }
    if (pending) {
      problems.push(`${file}:${pending.line}: manual:${pending.kind} marker is not directly above a fenced block`);
      pending = undefined;
    }
    if (!ANY_MANUAL_COMMENT.test(line)) continue;
    const marker = MARKER.exec(line);
    if (!marker) {
      problems.push(`${file}:${i + 1}: malformed manual marker: ${line.trim()}`);
      continue;
    }
    const kind = marker[1];
    const attrs = Object.fromEntries([...marker[2].matchAll(ATTRIBUTE)].map((m) => [m[1], m[2]]));
    if (kind === 'compat') {
      markers.push({ file, line: i + 1, kind, attrs });
      continue;
    }
    if (!BLOCK_KINDS.has(kind)) {
      problems.push(`${file}:${i + 1}: unknown manual marker kind "${kind}"`);
      continue;
    }
    const required = REQUIRED_ATTRIBUTE[kind];
    if (!attrs[required] || !attrs[required].trim()) {
      problems.push(`${file}:${i + 1}: manual:${kind} needs a non-empty ${required}="…"`);
      continue;
    }
    pending = { line: i + 1, kind, attrs };
  }
  if (pending) problems.push(`${file}:${pending.line}: manual:${pending.kind} marker is not directly above a fenced block`);
  return { blocks, markers, problems };
}

/**
 * The commands of a `run`/`commands` block, or of a recipe's `script`: one per
 * line, blank lines and `#` comments dropped, a trailing ` # comment` removed,
 * whitespace collapsed.
 */
export function commandsOf(body) {
  return body
    .split('\n')
    .map((line) => line.replace(/\s+#.*$/, '').trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
    .map((line) => line.replace(/\s+/g, ' '));
}

/** A safe relative POSIX path: no absolute, no `..`, no backslash, no empty segment. */
function safeRelative(path) {
  if (!path || path.includes('\\') || path.startsWith('/') || /^[A-Za-z]:/.test(path)) return false;
  const segments = path.split('/');
  return segments.every((s) => s !== '' && s !== '.' && s !== '..');
}

/**
 * Validate the whole manual and build the tutorial. `manual` maps a
 * repository-relative manual path to its text; `tutorial` names the one file
 * that is materialized; `strict` is the set of files in which every block must
 * be marked; `repoRoot` resolves `from=` paths.
 *
 * @returns {Promise<{ problems: string[], files: Map<string,string>, includes: {from:string,to:string}[], runs: Map<string,string[]>, recipe?: Block, commands: Map<string,string[]>, compat?: string, blocks: Block[] }>}
 */
export async function loadManual({ manual, tutorial, strict, repoRoot, runHomes = RUN_HOMES }) {
  const problems = [];
  const all = [];
  const compat = [];
  for (const [file, text] of manual) {
    const parsed = parseManual(text, file);
    problems.push(...parsed.problems);
    all.push(...parsed.blocks);
    compat.push(...parsed.markers.filter((m) => m.kind === 'compat'));
    if (strict.has(file)) {
      problems.push(...codeBlockAgreement(text, file, parsed.blocks));
      for (const block of parsed.blocks) {
        if (!block.kind) {
          problems.push(`${file}:${block.line}: fenced block has no manual marker — mark what the gate does with it, or manual:skip with a reason`);
        }
      }
    }
  }
  if (!manual.has(tutorial)) problems.push(`the tutorial ${tutorial} is not in the manual`);

  const files = new Map();
  const includes = [];
  const runs = new Map();
  const commands = new Map();
  const recipes = new Map();
  const seen = (map, key, block, what) => {
    if (map.has(key)) {
      problems.push(`${block.file}:${block.line}: duplicate ${what} "${key}"`);
      return true;
    }
    return false;
  };

  for (const block of all) {
    if (!block.kind) continue;
    const where = `${block.file}:${block.line}`;
    if (TUTORIAL_KINDS.has(block.kind) && block.file !== tutorial) {
      problems.push(`${where}: manual:${block.kind} is only legal in the tutorial (${tutorial})`);
      continue;
    }
    switch (block.kind) {
      case 'file': {
        const path = block.attrs.path;
        if (!safeRelative(path)) problems.push(`${where}: file path "${path}" is not a safe relative path`);
        else if (!seen(files, path, block, 'tutorial file')) files.set(path, block.body);
        break;
      }
      case 'include': {
        const from = block.attrs.from;
        if (!safeRelative(from)) {
          problems.push(`${where}: include from="${from}" is not a safe repository-relative path`);
          break;
        }
        for (const line of commandsOf(block.body)) {
          // A trailing "/" names a directory, copied whole (#34: the vendored
          // Typst packages and fonts); without one, the line must be a file.
          const directory = line.endsWith('/');
          const path = directory ? line.slice(0, -1) : line;
          if (!safeRelative(path)) {
            problems.push(`${where}: included path "${line}" is not a safe relative path`);
            continue;
          }
          const source = join(repoRoot, from, path);
          if (!existsSync(source)) problems.push(`${where}: stale include — ${from}/${line} does not exist`);
          else if (statSync(source).isDirectory() !== directory) {
            problems.push(`${where}: included path "${line}" is ${directory ? 'a file; drop the trailing /' : 'a directory; write it with a trailing /'}`);
          }
          const overlaps = (i) => i.to === path || (i.directory && path.startsWith(`${i.to}/`)) || (directory && i.to.startsWith(`${path}/`));
          if (includes.some(overlaps)) problems.push(`${where}: duplicate tutorial file "${line}"`);
          includes.push(directory ? { from: `${from}/${path}`, to: path, directory: true } : { from: `${from}/${path}`, to: path });
        }
        break;
      }
      case 'run': {
        const home = runHomes[block.attrs.id] ?? tutorial;
        if (block.file !== home) {
          problems.push(
            home === tutorial
              ? `${where}: manual:run is only legal in the tutorial (${tutorial})`
              : `${where}: manual:run id="${block.attrs.id}" is only legal in ${home}`,
          );
          break;
        }
        if (!seen(runs, block.attrs.id, block, 'run id')) runs.set(block.attrs.id, commandsOf(block.body));
        break;
      }
      case 'commands':
        if (!seen(commands, block.attrs.of, block, 'commands block for')) commands.set(block.attrs.of, commandsOf(block.body));
        break;
      case 'recipe':
        if (!seen(recipes, block.attrs.id, block, 'recipe id')) recipes.set(block.attrs.id, block);
        break;
      case 'excerpt': {
        const from = block.attrs.from;
        const source = join(repoRoot, from);
        if (!safeRelative(from) || !existsSync(source)) {
          problems.push(`${where}: stale excerpt — ${from} does not exist`);
          break;
        }
        const text = await readFile(source, 'utf8');
        if (block.body === '' || !text.includes(block.body)) {
          problems.push(`${where}: stale excerpt — the block is not verbatim in ${from}`);
        }
        break;
      }
      default:
        break; // skip: deliberately unexamined, with its reason in the marker
    }
  }
  // An included file that a file block also writes is a duplicate whichever came first.
  for (const { to, directory } of includes) {
    for (const path of files.keys()) if (path === to || (directory && path.startsWith(`${to}/`))) problems.push(`duplicate tutorial file "${path}" (a file block and an include)`);
  }

  // Missing and stale ids, against what check-guide consumes.
  const present = { run: runs, recipe: recipes, commands, file: files };
  for (const [kind, ids] of Object.entries(CONSUMED)) {
    for (const id of ids) if (!present[kind].has(id)) problems.push(`missing manual:${kind} "${id}" — check-guide consumes it`);
  }
  // A commands block may restate any consumed run (`ci` is required; the rest are optional).
  const allowed = { run: CONSUMED.run, recipe: CONSUMED.recipe, commands: CONSUMED.run };
  for (const kind of ['run', 'recipe', 'commands']) {
    for (const id of present[kind].keys()) {
      if (!allowed[kind].includes(id)) problems.push(`stale manual:${kind} "${id}" — nothing in check-guide consumes it`);
    }
  }
  for (const [of] of commands) if (!runs.has(of)) problems.push(`manual:commands of="${of}" names no run block`);

  if (compat.length !== 1) problems.push(`the manual needs exactly one manual:compat marker, found ${compat.length}`);
  return {
    problems,
    files,
    includes,
    runs,
    commands,
    recipe: recipes.get('github-actions'),
    compat: compat[0]?.attrs.version,
    blocks: all,
  };
}

/**
 * Where the fence reader and a CommonMark parser disagree about a file's code
 * blocks. Every `code` node (fenced or indented, in any container) must match
 * a parsed block by its first line and its body; every parsed block must be a
 * `code` node. Returns problems; an empty array is agreement.
 */
export function codeBlockAgreement(text, file, blocks) {
  const problems = [];
  const nodes = [];
  const walk = (node) => {
    if (node.type === 'code') nodes.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  walk(fromMarkdown(text));
  const byLine = new Map(blocks.map((b) => [b.line, b]));
  const seen = new Set();
  for (const node of nodes) {
    const line = node.position.start.line;
    const block = byLine.get(line);
    if (!block) {
      problems.push(
        `${file}:${line}: a code block the manual gate cannot read (inside a blockquote or another container, or an indented code block) — ` +
          'write it as a fenced block at the top level or in a list item, and mark it',
      );
      continue;
    }
    seen.add(line);
    const body = node.value === '' ? '' : `${node.value}\n`;
    if (body !== block.body) problems.push(`${file}:${line}: the manual gate reads this block differently from Markdown — fix its indentation`);
  }
  for (const block of blocks) {
    if (!seen.has(block.line)) problems.push(`${file}:${block.line}: the manual gate parsed a fenced block here that Markdown does not render as code`);
  }
  return problems;
}

/** Is any text in the manual's blocks a literal credential? */
export function literalCredentials(text) {
  const found = [];
  if (/(?:ghp_|github_pat_)[A-Za-z0-9_-]{8,}/.test(text)) found.push('a GitHub personal access token');
  for (const m of text.matchAll(/_authToken=([^\s"'`]*)/g)) {
    if (!/^\$\{[A-Z_][A-Z0-9_]*\}$/.test(m[1])) found.push(`_authToken=${m[1]} (only a \${VARIABLE} reference is allowed)`);
  }
  return found;
}

/**
 * The structural rules for the illustrative GitHub Actions recipe. YAML-parsed and
 * asserted here, offline: `glab ci lint` needs a hosted project and the
 * network, and a consumer recipe has no hosted project in this repository.
 *
 * @param {string} yamlText
 * @param {{ commands: string[], registryProjectId: string, nodeFloor: string, pnpmVersion: string }} expected
 * @returns {string[]} problems
 */
/**
 * Validate the illustrative GitHub Actions workflow recipe offline.
 */
export function checkRecipe(yamlText, { commands, nodeFloor, pnpmVersion, version: pkgVersion, tarball }) {
  const problems = [];
  const doc = parseDocument(yamlText, { uniqueKeys: true });
  for (const error of doc.errors) problems.push(`recipe does not parse as YAML: ${error.message.split('\n')[0]}`);
  if (problems.length > 0) return problems;
  const tree = doc.toJS();
  if (tree === null || typeof tree !== 'object' || Array.isArray(tree)) return ['recipe is not a YAML mapping'];

  if ('include' in tree) problems.push('recipe uses include: — the recipe is documentation to adapt, never a published component');
  const jobsObj = tree.jobs;
  if (!jobsObj || typeof jobsObj !== 'object' || Array.isArray(jobsObj)) {
    return [...problems, 'recipe must define a jobs mapping'];
  }
  const jobs = Object.entries(jobsObj);
  if (jobs.length !== 1) {
    problems.push(`recipe must define exactly one job, found ${jobs.length}: ${jobs.map(([k]) => k).join(', ')}`);
    return problems;
  }
  const [name, job] = jobs[0];
  if (!job || typeof job !== 'object') return [...problems, `job ${name} is not a mapping`];
  if ('uses' in job) problems.push(`job ${name} calls a reusable workflow (uses:) — the recipe is documentation to adapt`);
  if (name === 'pages' || name === 'deploy' || job.environment !== undefined) {
    problems.push(`job ${name} deploys (pages / environment / deploy) — deployment is the consumer's, and the recipe implements none`);
  }

  const steps = Array.isArray(job.steps) ? job.steps : [];
  const nodeStep = steps.find((s) => typeof s?.uses === 'string' && s.uses.startsWith('actions/setup-node@'));
  const nodeVerRaw = nodeStep?.with?.['node-version'];
  const version = typeof nodeVerRaw === 'string' && /^(\d+\.\d+\.\d+)$/.test(nodeVerRaw) ? nodeVerRaw : null;
  if (!version) problems.push(`job ${name} actions/setup-node node-version "${nodeVerRaw}" is not an exact <x.y.z> version`);
  else if (!semver.satisfies(version, nodeFloor)) problems.push(`job ${name} node ${version} does not satisfy the floor ${nodeFloor}`);

  const pnpmStep = steps.find((s) => typeof s?.run === 'string' && s.run.includes('corepack enable pnpm'));
  const expectedPnpm = [
    'corepack enable pnpm',
    'corepack install',
    `test "$(pnpm --version)" = ${pnpmVersion}`,
  ];
  const actualPnpm = typeof pnpmStep?.run === 'string' ? commandsOf(pnpmStep.run) : [];
  if (JSON.stringify(actualPnpm) !== JSON.stringify(expectedPnpm)) {
    problems.push(`job ${name} must set up and verify pinned pnpm ${pnpmVersion} via Corepack`);
  }

  const releaseBase = `https://github.com/xiam/manifold/releases/download/v${pkgVersion}/`;
  const expectedArchiveCommands = [
    'mkdir -p ../releases',
    `curl -fsSL -o ../releases/${tarball} ${releaseBase}${tarball}`,
    `curl -fsSL -o ../releases/SHA256SUMS ${releaseBase}SHA256SUMS`,
    `curl -fsSL -o ../releases/SHA512SUMS ${releaseBase}SHA512SUMS`,
    '(cd ../releases && sha256sum --check SHA256SUMS && sha512sum --check SHA512SUMS)',
  ];
  const archiveStepIdx = steps.findIndex(
    (s) => typeof s?.run === 'string' && commandsOf(s.run).some((c) => c.includes('../releases')),
  );
  const archiveStep = archiveStepIdx >= 0 ? steps[archiveStepIdx] : null;
  if (!archiveStep) {
    problems.push(`job ${name} must stage and verify ../releases/${tarball} before frozen install`);
  } else {
    if (archiveStep.if !== undefined) {
      problems.push(`job ${name} archive staging step must run unconditionally (remove "if: ${String(archiveStep.if)}")`);
    }
    const actualArchive = commandsOf(archiveStep.run);
    if (JSON.stringify(actualArchive) !== JSON.stringify(expectedArchiveCommands)) {
      problems.push(
        `job ${name} archive staging step must execute ${JSON.stringify(expectedArchiveCommands)}, got ${JSON.stringify(actualArchive)}`,
      );
    }
  }

  const buildStepIdx = steps.findIndex((s) => typeof s?.run === 'string' && s !== pnpmStep && s !== archiveStep);
  if (archiveStepIdx >= 0 && buildStepIdx >= 0 && archiveStepIdx > buildStepIdx) {
    problems.push(`job ${name} must stage the release archive before running install/build commands`);
  }

  const runSteps = steps
    .filter((s) => typeof s?.run === 'string' && s !== pnpmStep && s !== archiveStep)
    .flatMap((s) => commandsOf(s.run));
  if (JSON.stringify(runSteps) !== JSON.stringify(commands)) {
    problems.push(`recipe script ${JSON.stringify(runSteps)} differs from the exercised sequence ${JSON.stringify(commands)}`);
  }

  const uploadStep = steps.find((s) => typeof s?.uses === 'string' && s.uses.startsWith('actions/upload-artifact@'));
  if (uploadStep?.with?.path !== 'dist/') problems.push(`job ${name} does not retain dist/ as an artifact`);

  problems.push(...literalCredentials(yamlText).map((c) => `recipe contains a literal credential: ${c}`));
  return problems;
}

/**
 * Heading anchor rule: lower-case, drop everything but letters, digits,
 * `_`, spaces and hyphens, then each space becomes a hyphen. Hyphens are not
 * collapsed (` — ` becomes `--`). A repeated heading gets `-1`, `-2`, ….
 */
export function headingAnchors(markdown) {
  const anchors = new Set();
  const counts = new Map();
  let fence;
  for (const line of markdown.split('\n')) {
    const open = /^ *(`{3,}|~{3,})/.exec(line);
    if (open) {
      if (!fence) fence = open[1][0];
      else if (line.trimStart().startsWith(fence.repeat(3))) fence = undefined;
      continue;
    }
    if (fence) continue;
    const heading = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!heading) continue;
    const text = heading[1]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[`*]/g, '');
    const base = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_\s-]/gu, '')
      .replace(/ /g, '-');
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    anchors.add(n === 0 ? base : `${base}-${n}`);
  }
  return anchors;
}

/**
 * Every relative Markdown link in `text` (outside fenced blocks), resolved
 * from `file`. Returns problems for a target that does not exist, or an
 * anchor that a Markdown target does not define.
 */
export async function checkRelativeLinks(text, file, repoRoot) {
  const problems = [];
  let fence;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const open = /^ *(`{3,}|~{3,})/.exec(line);
    if (open) {
      if (!fence) fence = open[1][0];
      else if (line.trimStart().startsWith(fence.repeat(3))) fence = undefined;
      continue;
    }
    if (fence) continue;
    const prose = line.replace(/`[^`]*`/g, '');
    for (const m of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1];
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue; // absolute URL
      const [pathPart, anchor] = target.split('#');
      const resolved = pathPart === '' ? join(repoRoot, file) : resolve(dirname(join(repoRoot, file)), pathPart);
      const rel = relative(repoRoot, resolved).split(sep).join('/');
      if (rel.startsWith('..')) {
        problems.push(`${file}:${i + 1}: link ${target} leaves the repository`);
        continue;
      }
      if (!existsSync(resolved)) {
        problems.push(`${file}:${i + 1}: link ${target} — ${rel} does not exist`);
        continue;
      }
      if (anchor && resolved.endsWith('.md')) {
        const anchors = headingAnchors(await readFile(resolved, 'utf8'));
        if (!anchors.has(anchor)) problems.push(`${file}:${i + 1}: link ${target} — ${rel} has no heading #${anchor}`);
      }
    }
  }
  return problems;
}

