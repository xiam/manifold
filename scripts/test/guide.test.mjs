/**
 * Focused tests for the executable consumer manual: the
 * marker grammar, the static rules, the recipe check and the link check, each
 * held to a table of inputs. Nothing here installs or builds; that is
 * `node scripts/check-guide.mjs`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkRecipe, checkRelativeLinks, commandsOf, headingAnchors, literalCredentials, loadManual, parseManual } from '../lib/manual.mjs';
import { CANDIDATE_RESOLVE, initCommands, readManual, retrievalCommands, tarballName, upgradeCommands, validateManual } from '../check-guide.mjs';

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const T = 'docs/manual/getting-started.md';
const U = 'docs/manual/upgrading.md';
const fence = (lang, body) => `\`\`\`${lang}\n${body}\`\`\`\n`;

/** A complete minimal manual that passes every rule, to mutate one rule at a time. */
const MINIMAL = new Map([
  [
    T,
    [
      '<!-- manual:compat version="1.2.3" -->',
      '<!-- manual:run id="init" -->',
      fence('sh', 'node .manifold-init/package/dist/cli.js init kestrel-site --archive releases/a.tgz\n'),
      '<!-- manual:file path=".gitignore" -->',
      fence('gitignore', '/node_modules/\n/dist/\n/.astro/\n'),
      '<!-- manual:file path="tsconfig.json" -->',
      fence('json', '{}\n'),
      '<!-- manual:include from="fixture" -->',
      fence('text', 'src/a.ts\n'),
      '<!-- manual:run id="bootstrap" -->',
      fence('sh', 'pnpm install --no-frozen-lockfile\n'),
      '<!-- manual:run id="ci" -->',
      fence('sh', 'pnpm install --frozen-lockfile\n'),
    ].join('\n'),
  ],
  [
    'docs/manual/publishing.md',
    ['<!-- manual:commands of="ci" -->', fence('sh', 'pnpm install --frozen-lockfile\n'), '<!-- manual:recipe id="github-actions" -->', fence('yaml', 'a: 1\n')].join('\n'),
  ],
  ['docs/manual/content.md', ['<!-- manual:run id="figures" -->', fence('sh', 'pnpm exec manifold figures build\n')].join('\n')],
  [
    U,
    [
      '<!-- manual:run id="upgrade" -->',
      fence('sh', 'pnpm exec manifold upgrade ../releases/a.tgz --dry-run\npnpm exec manifold upgrade ../releases/a.tgz\npnpm install --frozen-lockfile\n'),
      '<!-- manual:run id="candidate" -->',
      fence('sh', 'pnpm install --lockfile-only --no-frozen-lockfile\npnpm install --frozen-lockfile\n'),
      '<!-- manual:run id="retrieve" -->',
      fence('sh', 'tar -xOzf a.tgz package/consumer-pins.json\n'),
    ].join('\n'),
  ],
]);

let root;
test.before(async () => {
  root = await mkdtemp(join(tmpdir(), 'manual-test-'));
  await mkdir(join(root, 'fixture', 'src'), { recursive: true });
  await writeFile(join(root, 'fixture', 'src', 'a.ts'), 'export const a = 1;\nexport const b = 2;\n');
  await mkdir(join(root, 'fixture', 'vendor', 'pkg'), { recursive: true });
  await writeFile(join(root, 'fixture', 'vendor', 'pkg', 'lib.typ'), '#let x = 1\n');
});
test.after(() => rm(root, { recursive: true, force: true }));

const load = (manual, strict = new Set(manual.keys())) => loadManual({ manual, tutorial: T, strict, repoRoot: root });
const withFile = (file, text) => new Map([...MINIMAL, [file, text]]);
const appendTo = (file, text) => withFile(file, `${MINIMAL.get(file) ?? ''}\n${text}`);

test('a directory include is copied whole, recorded as a directory', async () => {
  const loaded = await load(appendTo(T, `<!-- manual:include from="fixture" -->\n${fence('text', 'vendor/\n')}`));
  assert.deepEqual(loaded.problems, []);
  assert.deepEqual(loaded.includes.at(-1), { from: 'fixture/vendor', to: 'vendor', directory: true });
});

test('the minimal manual passes every rule', async () => {
  const loaded = await load(MINIMAL);
  assert.deepEqual(loaded.problems, []);
  assert.deepEqual(loaded.runs.get('candidate'), [...CANDIDATE_RESOLVE, 'pnpm install --frozen-lockfile']);
  assert.equal(loaded.compat, '1.2.3');
  assert.deepEqual(loaded.includes, [{ from: 'fixture/src/a.ts', to: 'src/a.ts' }]);
  assert.deepEqual(loaded.runs.get('ci'), ['pnpm install --frozen-lockfile']);
});

// --- The one rule that closes the class: every block is marked ---------------

const MARKING = [
  ['an unmarked block in a strict file', appendTo(T, fence('sh', 'echo hi\n')), /fenced block has no manual marker/],
  ['a marker separated from its fence by a blank line', appendTo(T, `<!-- manual:skip reason="x" -->\n\n${fence('sh', 'x\n')}`), /not directly above a fenced block/],
  ['a marker with no fence at all', appendTo(T, '<!-- manual:skip reason="x" -->\nprose'), /not directly above a fenced block/],
  ['a malformed marker', appendTo(T, `<!-- manual:skip reason=x -->\n${fence('sh', 'x\n')}`), /malformed manual marker/],
  ['an unknown kind', appendTo(T, `<!-- manual:exec id="x" -->\n${fence('sh', 'x\n')}`), /unknown manual marker kind "exec"/],
  ['a skip with no reason', appendTo(T, `<!-- manual:skip reason=" " -->\n${fence('sh', 'x\n')}`), /needs a non-empty reason/],
  ['an indented unmarked block (inside a list item)', appendTo(T, `- item\n\n  ${fence('sh', 'x\n').replace(/\n(?=.)/g, '\n  ')}`), /fenced block has no manual marker/],
  ['an unterminated fence', appendTo(T, '```sh\npnpm install --frozen-lockfile\n'), /unterminated fenced block/],
  // Round-1 finding: containers the fence reader does not handle must fail, not vanish.
  ['an unmarked fence inside a blockquote', appendTo(T, '> ```sh\n> pnpm run command-that-does-not-exist\n> ```\n'), /a code block the manual gate cannot read/],
  ['a marked fence inside a blockquote', appendTo(T, '> <!-- manual:skip reason="x" -->\n> ```sh\n> pnpm install --frozen-lockfile\n> ```\n'), /a code block the manual gate cannot read/],
  ['an indented code block', appendTo(T, 'prose\n\n    pnpm run hidden\n'), /a code block the manual gate cannot read/],
  ['a fence Markdown reads as HTML (inside <details>)', appendTo(T, `<details>\n<!-- manual:skip reason="x" -->\n${fence('sh', 'pnpm install --frozen-lockfile\n')}</details>\n`), /Markdown does not render as code/],
];
for (const [label, manual, expected] of MARKING) {
  test(`refused: ${label}`, async () => {
    const { problems } = await load(manual);
    assert.ok(problems.some((p) => expected.test(p)), `expected ${expected}, got ${JSON.stringify(problems)}`);
  });
}

test('an unmarked block outside the strict set is allowed (the legacy post chapter)', async () => {
  const manual = withFile('docs/manual/posts.md', fence('sh', 'pnpm run anything\n'));
  const { problems } = await load(manual, new Set([...MINIMAL.keys()]));
  assert.deepEqual(problems, []);
});

test('an indented marked fence is parsed and dedented', () => {
  const { blocks, problems } = parseManual('- step\n\n  <!-- manual:skip reason="r" -->\n  ```ts\n  const a = 1;\n    nested();\n  ```\n', 'x.md');
  assert.deepEqual(problems, []);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].kind, 'skip');
  assert.equal(blocks[0].body, 'const a = 1;\n  nested();\n');
});

// --- Tutorial-only kinds, paths, includes, excerpts ----------------------------

const RULES = [
  ['a file block outside the tutorial', appendTo('docs/manual/publishing.md', `<!-- manual:file path="x" -->\n${fence('ts', 'x\n')}`), /only legal in the tutorial/],
  ['a run block outside the tutorial', appendTo('docs/manual/publishing.md', `<!-- manual:run id="ci" -->\n${fence('sh', 'x\n')}`), /only legal in the tutorial/],
  ['a parent-escaping file path', appendTo(T, `<!-- manual:file path="../x" -->\n${fence('ts', 'x\n')}`), /not a safe relative path/],
  ['an absolute file path', appendTo(T, `<!-- manual:file path="/etc/x" -->\n${fence('ts', 'x\n')}`), /not a safe relative path/],
  ['a backslash file path', appendTo(T, `<!-- manual:file path="a\\b" -->\n${fence('ts', 'x\n')}`), /not a safe relative path/],
  ['a duplicate file block', appendTo(T, `<!-- manual:file path="tsconfig.json" -->\n${fence('json', '{}\n')}`), /duplicate tutorial file "tsconfig\.json"/],
  ['a file block and an include writing one path', appendTo(T, `<!-- manual:file path="src/a.ts" -->\n${fence('ts', 'x\n')}`), /duplicate tutorial file "src\/a\.ts"/],
  ['a stale include (the fixture file is gone)', appendTo(T, `<!-- manual:include from="fixture" -->\n${fence('text', 'src/gone.ts\n')}`), /stale include — fixture\/src\/gone\.ts does not exist/],
  ['an include escaping its root', appendTo(T, `<!-- manual:include from="fixture" -->\n${fence('text', '../secret\n')}`), /not a safe relative path/],
  ['a directory named without its trailing /', appendTo(T, `<!-- manual:include from="fixture" -->\n${fence('text', 'vendor\n')}`), /included path "vendor" is a directory; write it with a trailing \//],
  ['a file named with a trailing /', appendTo(T, `<!-- manual:include from="fixture" -->\n${fence('text', 'src/b.ts/\n')}`), /stale include — fixture\/src\/b\.ts\/ does not exist|is a file; drop the trailing \//],
  ['a stale directory include', appendTo(T, `<!-- manual:include from="fixture" -->\n${fence('text', 'gone/\n')}`), /stale include — fixture\/gone\/ does not exist/],
  ['a file inside an included directory, included again', appendTo(T, `<!-- manual:include from="fixture" -->\n${fence('text', 'vendor/\nvendor/pkg/lib.typ\n')}`), /duplicate tutorial file "vendor\/pkg\/lib\.typ"/],
  ['the figures run outside the content chapter', appendTo(T, `<!-- manual:run id="figures" -->\n${fence('sh', 'pnpm run figures:build\n')}`), /run "figures"|figures/],
  ['an excerpt that drifted from its file', appendTo(T, `<!-- manual:excerpt from="fixture/src/a.ts" -->\n${fence('ts', 'export const a = 2;\n')}`), /stale excerpt — the block is not verbatim/],
  ['an excerpt of a missing file', appendTo(T, `<!-- manual:excerpt from="fixture/src/gone.ts" -->\n${fence('ts', 'x\n')}`), /stale excerpt — fixture\/src\/gone\.ts does not exist/],
  ['a duplicate run id', appendTo(T, `<!-- manual:run id="ci" -->\n${fence('sh', 'pnpm install --frozen-lockfile\n')}`), /duplicate run id "ci"/],
  // #9: the upgrade and retrieval runs live in the upgrading chapter, and only there.
  ['a candidate run in the tutorial', appendTo(T, `<!-- manual:run id="candidate" -->\n${fence('sh', 'pnpm install --frozen-lockfile\n')}`), /manual:run id="candidate" is only legal in docs\/manual\/upgrading\.md/],
  ['an upgrade run in the tutorial', appendTo(T, `<!-- manual:run id="upgrade" -->\n${fence('sh', 'pnpm exec manifold upgrade ../releases/a.tgz\n')}`), /manual:run id="upgrade" is only legal in docs\/manual\/upgrading\.md/],
  ['an init run in the upgrading chapter', appendTo(U, `<!-- manual:run id="init" -->\n${fence('sh', 'node cli.js init a\n')}`), /only legal in the tutorial/],
  ['a retrieve run in the publishing chapter', appendTo('docs/manual/publishing.md', `<!-- manual:run id="retrieve" -->\n${fence('sh', 'x\n')}`), /manual:run id="retrieve" is only legal in docs\/manual\/upgrading\.md/],
  ['a ci run in the upgrading chapter', appendTo(U, `<!-- manual:run id="ci" -->\n${fence('sh', 'pnpm install --frozen-lockfile\n')}`), /only legal in the tutorial/],
];
for (const [label, manual, expected] of RULES) {
  test(`refused: ${label}`, async () => {
    const { problems } = await load(manual);
    assert.ok(problems.some((p) => expected.test(p)), `expected ${expected}, got ${JSON.stringify(problems)}`);
  });
}

test('a marked fence inside a list item agrees with Markdown and passes', async () => {
  const { problems } = await load(appendTo(T, '- a step:\n\n  <!-- manual:skip reason="x" -->\n  ```sh\n  pnpm install --frozen-lockfile\n  ```\n'));
  assert.deepEqual(problems, []);
});

test('an excerpt verbatim in its file passes, partial lines included', async () => {
  const { problems } = await load(appendTo(T, `<!-- manual:excerpt from="fixture/src/a.ts" -->\n${fence('ts', 'export const b = 2;\n')}`));
  assert.deepEqual(problems, []);
});

// --- Missing and stale ids -----------------------------------------------------

const IDS = [
  ['a missing run id', withFile(T, MINIMAL.get(T).replace('<!-- manual:run id="ci" -->', '<!-- manual:skip reason="x" -->')), /missing manual:run "ci"/],
  ['a missing init run', withFile(T, MINIMAL.get(T).replace('<!-- manual:run id="init" -->', '<!-- manual:skip reason="x" -->')), /missing manual:run "init"/],
  ['a missing upgrade run', withFile(U, MINIMAL.get(U).replace('<!-- manual:run id="upgrade" -->', '<!-- manual:skip reason="x" -->')), /missing manual:run "upgrade"/],
  ['a missing candidate run', withFile(U, MINIMAL.get(U).replace('<!-- manual:run id="candidate" -->', '<!-- manual:skip reason="x" -->')), /missing manual:run "candidate"/],
  ['a missing retrieve run', withFile(U, MINIMAL.get(U).replace('<!-- manual:run id="retrieve" -->', '<!-- manual:skip reason="x" -->')), /missing manual:run "retrieve"/],
  ['a missing file the gate consumes', withFile(T, MINIMAL.get(T).replace('<!-- manual:file path="tsconfig.json" -->', '<!-- manual:skip reason="x" -->')), /missing manual:file "tsconfig\.json"/],
  ['a missing recipe', withFile('docs/manual/publishing.md', MINIMAL.get('docs/manual/publishing.md').replace('manual:recipe id="github-actions"', 'manual:skip reason="x"')), /missing manual:recipe "github-actions"/],
  ['a stale run id nothing consumes', appendTo(T, `<!-- manual:run id="deploy" -->\n${fence('sh', 'x\n')}`), /stale manual:run "deploy"/],
  ['a stale recipe id', appendTo('docs/manual/publishing.md', `<!-- manual:recipe id="github" -->\n${fence('yaml', 'a: 1\n')}`), /stale manual:recipe "github"/],
  ['commands of a run that does not exist', appendTo('docs/manual/publishing.md', `<!-- manual:commands of="nope" -->\n${fence('sh', 'x\n')}`), /names no run block/],
  ['no compat marker', withFile(T, MINIMAL.get(T).replace('<!-- manual:compat version="1.2.3" -->\n', '')), /exactly one manual:compat marker, found 0/],
  ['two compat markers', appendTo(T, '<!-- manual:compat version="1.2.3" -->'), /exactly one manual:compat marker, found 2/],
];
for (const [label, manual, expected] of IDS) {
  test(`refused: ${label}`, async () => {
    const { problems } = await load(manual);
    assert.ok(problems.some((p) => expected.test(p)), `expected ${expected}, got ${JSON.stringify(problems)}`);
  });
}

// --- Commands and credentials ---------------------------------------------------

test('commandsOf drops blank lines and comments, and collapses whitespace', () => {
  assert.deepEqual(commandsOf('# heading\npnpm install --frozen-lockfile   # from the lockfile\n\n  pnpm   run build\n'), ['pnpm install --frozen-lockfile', 'pnpm run build']);
});

const CREDENTIALS = [
  ['//h/:_authToken=${NPM_TOKEN}', []],
  ['//h/:_authToken=abc123', [/_authToken=abc123/]],
  ['//h/:_authToken=$NPM_TOKEN', [/_authToken=\$NPM_TOKEN/]],
  ['token ghp_AbCdEfGh12345678', [/GitHub personal access token/]],
];
for (const [text, expected] of CREDENTIALS) {
  test(`literalCredentials(${JSON.stringify(text)})`, () => {
    const found = literalCredentials(text);
    assert.equal(found.length, expected.length, JSON.stringify(found));
    expected.forEach((re, i) => assert.match(found[i], re));
  });
}

// --- The recipe ------------------------------------------------------------------

const ARCHIVE_LINES = [
  'mkdir -p ../releases',
  'curl -fsSL -o ../releases/maquinista-dev-manifold-0.5.0.tgz https://github.com/xiam/manifold/releases/download/v0.5.0/maquinista-dev-manifold-0.5.0.tgz',
  'curl -fsSL -o ../releases/SHA256SUMS https://github.com/xiam/manifold/releases/download/v0.5.0/SHA256SUMS',
  'curl -fsSL -o ../releases/SHA512SUMS https://github.com/xiam/manifold/releases/download/v0.5.0/SHA512SUMS',
  '(cd ../releases && sha256sum --check SHA256SUMS && sha512sum --check SHA512SUMS)',
];
const recipe = ({
  head = '',
  jobName = 'site',
  nodeVersion = '"22.22.2"',
  pnpmLines = ['corepack enable pnpm', 'corepack install', 'test "$(pnpm --version)" = 12.28.0'],
  archiveLines = ARCHIVE_LINES,
  script = ['pnpm install --frozen-lockfile', 'pnpm run build'],
  uploadPath = 'dist/',
  jobExtra = '',
  tail = '',
} = {}) => {
  const upload = uploadPath
    ? `      - uses: actions/upload-artifact@v4\n        with:\n          name: site-dist\n          path: ${uploadPath}\n`
    : '';
  const archive = archiveLines
    ? ['      - name: Download and verify Manifold release archive', '        run: |', ...archiveLines.map((l) => `          ${l}`)]
    : [];
  return [
    `${head}name: Build and verify site`,
    'on: [pull_request]',
    'jobs:',
    `  ${jobName}:`,
    '    runs-on: ubuntu-latest',
    jobExtra ? `    ${jobExtra}` : null,
    '    steps:',
    '      - uses: actions/checkout@v4',
    '      - uses: actions/setup-node@v4',
    '        with:',
    `          node-version: ${nodeVersion}`,
    '      - name: Enable pinned pnpm',
    '        run: |',
    ...pnpmLines.map((l) => `          ${l}`),
    ...archive,
    '      - name: Build',
    '        run: |',
    ...script.map((c) => `          ${c}`),
    upload ? upload.trimEnd() : null,
    tail || null,
  ]
    .filter((line) => line !== null)
    .join('\n') + '\n';
};
const EXPECTED = {
  commands: ['pnpm install --frozen-lockfile', 'pnpm run build'],
  nodeFloor: '>=22.22.0',
  pnpmVersion: '12.28.0',
  version: '0.5.0',
  tarball: 'maquinista-dev-manifold-0.5.0.tgz',
};

test('a conforming recipe passes', () => {
  assert.deepEqual(checkRecipe(recipe(), EXPECTED), []);
});

const RECIPES = [
  ['YAML that does not parse', 'jobs: [unclosed\n', /does not parse as YAML/],
  ['a duplicate key', `${recipe()}jobs:\n  x: {}\n`, /does not parse as YAML/],
  ['an include', recipe({ head: "include:\n  - file: '/t.yml'\n" }), /uses include:/],
  ['a reusable workflow call', recipe({ jobExtra: 'uses: org/repo/.github/workflows/site.yml@main' }), /reusable workflow/],
  ['two jobs', recipe({ tail: '  other:\n    runs-on: ubuntu-latest\n    steps: []' }), /exactly one job, found 2/],
  ['a deployment environment', recipe({ jobExtra: 'environment: production' }), /deploys/],
  ['a pages job', recipe({ jobName: 'pages' }), /deploys/],
  ['a floating node version', recipe({ nodeVersion: '"22"' }), /not an exact <x\.y\.z> version/],
  ['a node version below the floor', recipe({ nodeVersion: '"22.21.0"' }), /does not satisfy the floor/],
  ['missing release archive staging step', recipe({ archiveLines: null }), /must stage and verify \.\.\/releases\/maquinista-dev-manifold-0\.5\.0\.tgz/],
  ['archive staging without checksum check', recipe({ archiveLines: ARCHIVE_LINES.slice(0, -1) }), /archive staging step must execute/],
  ['disabled archive staging step (commented out + true)', recipe({ archiveLines: [...ARCHIVE_LINES.map((l) => `# ${l}`), 'true'] }), /must stage and verify \.\.\/releases\/maquinista-dev-manifold-0\.5\.0\.tgz/],
  ['a script that differs from the tutorial', recipe({ script: ['pnpm install', 'pnpm run build'] }), /differs from the exercised sequence/],
  ['a script with an extra command', recipe({ script: ['pnpm install --frozen-lockfile', 'pnpm run build', 'pnpm test'] }), /differs from the exercised sequence/],
  ['wrong pnpm version check', recipe({ pnpmLines: ['corepack enable pnpm', 'corepack install', 'test "$(pnpm --version)" = 9.0.0'] }), /pinned pnpm 12\.28\.0/],
  ['dist/ not retained', recipe({ uploadPath: '' }), /does not retain dist\//],
  ['a literal token', recipe({ jobExtra: `env:\n      MY_VAR: "${['//h/:_auth', 'Token=', 'example-value'].join('')}"` }), /literal credential/],
];
for (const [label, yaml, expected] of RECIPES) {
  test(`recipe refused: ${label}`, () => {
    const problems = checkRecipe(yaml, EXPECTED);
    assert.ok(problems.some((p) => expected.test(p)), `expected ${expected}, got ${JSON.stringify(problems)}`);
  });
}

// --- Links and anchors ------------------------------------------------------------

test('headingAnchors follows standard anchor rules: punctuation dropped, hyphens not collapsed, duplicates numbered, fences ignored', () => {
  const anchors = headingAnchors('# 1a. An external consumer — install the package\n## `tsconfig.json` is required\n## Setup\n## Setup\n```md\n# not a heading\n```\n');
  assert.ok(anchors.has('1a-an-external-consumer--install-the-package'));
  assert.ok(anchors.has('tsconfigjson-is-required'));
  assert.ok(anchors.has('setup') && anchors.has('setup-1'));
  assert.ok(!anchors.has('not-a-heading'));
});

test('checkRelativeLinks reports a missing file and a missing anchor, and ignores URLs and code', async () => {
  await mkdir(join(root, 'docs'), { recursive: true });
  await writeFile(join(root, 'docs', 'b.md'), '# Real heading\n');
  const text = [
    '[ok](b.md#real-heading) [url](https://example.org/x) `[code](nope.md)`',
    '[gone](missing.md)',
    '[anchor](b.md#imaginary)',
    '```md\n[in a fence](nope.md)\n```',
  ].join('\n');
  const problems = await checkRelativeLinks(text, 'docs/a.md', root);
  assert.equal(problems.length, 2, JSON.stringify(problems));
  assert.match(problems[0], /missing\.md does not exist/);
  assert.match(problems[1], /has no heading #imaginary/);
});

// --- The real manual -----------------------------------------------------------

test('the repository manual passes every static rule', async () => {
  const { problems, loaded } = await validateManual(await readManual());
  assert.deepEqual(problems, []);
  // The tutorial materializes only post-init additions; package.json and pnpm-workspace.yaml come from manifold init.
  assert.ok(loaded.files.has('tsconfig.json') && loaded.files.has('.gitignore'));
  assert.ok(!loaded.files.has('package.json') && !loaded.includes.some(({ to }) => to === 'package.json' || to === 'pnpm-workspace.yaml'));
  assert.ok(loaded.runs.has('init') && loaded.runs.has('upgrade'));
  assert.ok(loaded.includes.every(({ from }) => from.startsWith('examples/project-site/')));
});

test('the manual compatibility level moves with the package version', async () => {
  const manual = await readManual();
  const readme = manual.get('docs/manual/README.md');
  const bumped = new Map([...manual, ['docs/manual/README.md', readme.replace(/manual:compat version="[^"]+"/, 'manual:compat version="9.9.9"')]]);
  const { problems } = await validateManual(bumped);
  assert.ok(problems.some((p) => /manual:compat version="9\.9\.9" but packages\/engine is/.test(p)), JSON.stringify(problems));
});

test('documented commands with shell syntax are refused', async () => {
  const manual = await readManual();
  const tutorial = manual.get(T).replace('pnpm run build\npnpm run verify\n', 'pnpm run build && pnpm run verify\n');
  const { problems } = await validateManual(new Map([...manual, [T, tutorial]]));
  assert.ok(problems.some((p) => /uses shell syntax/.test(p)), JSON.stringify(problems));
});

test('the tutorial must ignore install and build output while tracking its lockfile', async () => {
  const manual = await readManual();
  const tutorial = manual.get(T).replace('/node_modules/\n/dist/\n/.astro/\n', '/dist/\n/.astro/\n/pnpm-lock.yaml\n');
  const { problems } = await validateManual(new Map([...manual, [T, tutorial]]));
  assert.ok(problems.some((problem) => /tutorial \.gitignore must ignore/.test(problem)), JSON.stringify(problems));
});

test('literal credentials and private registry routing are refused even inside skip blocks', async () => {
  const manual = await readManual();
  const withSecret = manual.get(T).replace('node --version', '//h/:_authToken=secret-token\nnode --version');
  const { problems: secretProblems } = await validateManual(new Map([...manual, [T, withSecret]]));
  assert.ok(secretProblems.some((p) => /literal credential: _authToken=secret-token/.test(p)), JSON.stringify(secretProblems));

  const withPrivateRegistry = manual.get(T).replace('node --version', '@maquinista-dev:registry=https://registry.example/npm/\nnode --version');
  const { problems: regProblems } = await validateManual(new Map([...manual, [T, withPrivateRegistry]]));
  assert.ok(regProblems.some((p) => /must not carry private registry routing or auth lines/.test(p)), JSON.stringify(regProblems));
});

test('initCommands and upgradeCommands follow the archive-first CLI contract', () => {
  assert.deepEqual(initCommands('@maquinista-dev/manifold', '1.2.3'), [
    'mkdir -p .manifold-init',
    'tar -xzf releases/maquinista-dev-manifold-1.2.3.tgz -C .manifold-init',
    'node .manifold-init/package/dist/cli.js init kestrel-site --archive releases/maquinista-dev-manifold-1.2.3.tgz --theme ledger --title Kestrel --site https://kestrel.example --math',
  ]);
  assert.deepEqual(upgradeCommands('@maquinista-dev/manifold', '1.2.3', ['pnpm install --frozen-lockfile']), [
    'pnpm exec manifold upgrade ../releases/maquinista-dev-manifold-1.2.3.tgz --dry-run',
    'pnpm exec manifold upgrade ../releases/maquinista-dev-manifold-1.2.3.tgz',
    'pnpm install --frozen-lockfile',
  ]);
});

test('a tutorial overwriting init-generated package.json or pnpm-workspace.yaml is refused', async () => {
  const manual = await readManual();
  const withPkg = new Map([...manual, [T, `${manual.get(T)}\n<!-- manual:file path="package.json" -->\n\`\`\`json\n{}\n\`\`\`\n`]]);
  assert.ok((await validateManual(withPkg)).problems.some((p) => /must let manifold init generate package\.json/.test(p)));
});

// Legacy section anchors preserved by docs/INTEGRATION.md so existing links
// into the former single-page guide never silently break.
const LEGACY_INTEGRATION_ANCHORS = [
  'building-a-project-on-manifold',
  'what-you-supply-what-manifold-owns',
  '1-create-the-project',
  '1a-an-external-consumer--install-the-package',
  '1b-inside-the-manifold-repository--the-examplestidepool-fixture',
  '2-supply-identity--srcconststs',
  '3-add-content--srccontentconfigts',
  '4-supply-html-templates',
  '5-wire-the-machine-surfaces',
  '6-register-your-own-components',
  '7-verify',
  '7a-as-an-external-consumer--the-one-you-want',
  '7b-inside-the-manifold-repository--the-in-repo-harness',
  '8-upgrade-manifold',
];

test('docs/INTEGRATION.md keeps every legacy section anchor', async () => {
  const { readFile } = await import('node:fs/promises');
  const anchors = headingAnchors(await readFile(join(REPO_ROOT, 'docs', 'INTEGRATION.md'), 'utf8'));
  assert.deepEqual(LEGACY_INTEGRATION_ANCHORS.filter((a) => !anchors.has(a)), []);
});

// --- the upgrade sequence and retrieval -----------------------------------------------

test('a commands block may restate the candidate run; one naming an unknown run is stale', async () => {
  const ok = await load(appendTo('docs/manual/publishing.md', `<!-- manual:commands of="candidate" -->\n${fence('sh', 'pnpm install --frozen-lockfile\n')}`));
  assert.deepEqual(ok.problems, []);
  assert.deepEqual(ok.commands.get('candidate'), ['pnpm install --frozen-lockfile']);
  const stale = await load(appendTo('docs/manual/publishing.md', `<!-- manual:commands of="deploy" -->\n${fence('sh', 'x\n')}`));
  assert.ok(stale.problems.some((p) => /stale manual:commands "deploy"/.test(p)), JSON.stringify(stale.problems));
});

test('the repository candidate run resolves lock-only before running CI commands', async () => {
  const { loaded, problems } = await validateManual(await readManual());
  assert.deepEqual(problems, []);
  assert.deepEqual(loaded.runs.get('candidate'), [...CANDIDATE_RESOLVE, ...loaded.runs.get('ci')]);
});

test('a candidate run that installs before resolving, or a retrieve run at another version, is refused', async () => {
  const manual = await readManual();
  const fullInstall = new Map([...manual, [U, manual.get(U).replace(CANDIDATE_RESOLVE[0], 'pnpm install --no-frozen-lockfile')]]);
  assert.ok((await validateManual(fullInstall)).problems.some((p) => /run "candidate" is .*resolve lock-only/.test(p)));
  // Derived from the manual's own compatibility level, so a release bump cannot
  // turn this replacement into a no-op that the assertion then misreads.
  const { loaded } = await validateManual(manual);
  const current = tarballName('@maquinista-dev/manifold', loaded.compat);
  assert.ok(manual.get(U).includes(current), `${U} names no ${current}`);
  const otherVersion = new Map([...manual, [U, manual.get(U).replaceAll(current, tarballName('@maquinista-dev/manifold', '0.1.0'))]]);
  assert.ok((await validateManual(otherVersion)).problems.some((p) => /run "retrieve" is .*compatibility level/.test(p)));
});

test('tarballName and retrievalCommands read consumer-pins.json from a verified release archive', () => {
  assert.equal(tarballName('@maquinista-dev/manifold', '1.2.3'), 'maquinista-dev-manifold-1.2.3.tgz');
  assert.deepEqual(retrievalCommands('@maquinista-dev/manifold', '1.2.3'), [
    'tar -xOzf releases/maquinista-dev-manifold-1.2.3.tgz package/consumer-pins.json',
  ]);
});

test('a commands restatement of the candidate run is compared with the executed run', async () => {
  const manual = await readManual();
  const publishing = 'docs/manual/publishing.md';
  const candidate = (await validateManual(manual)).loaded.runs.get('candidate');
  const restate = (lines) => new Map([...manual, [publishing, `${manual.get(publishing)}\n<!-- manual:commands of="candidate" -->\n\`\`\`sh\n${lines.join('\n')}\n\`\`\`\n`]]);
  assert.deepEqual((await validateManual(restate(candidate))).problems, [], 'a faithful restatement passes');
  const drifted = (await validateManual(restate(['pnpm list']))).problems;
  assert.ok(
    drifted.some((p) => /manual:commands restatement of run "candidate" \["pnpm list"\] differs from run "candidate"/.test(p)),
    JSON.stringify(drifted),
  );
});

test('a conditionally disabled archive staging step in the CI recipe is refused', async () => {
  const manual = await readManual();
  const publishing = 'docs/manual/publishing.md';
  const src = manual.get(publishing);
  const needle = '      - name: Download and verify Manifold release archive\n';
  assert.ok(src.includes(needle), `${publishing} must contain the archive staging step`);
  const conditional = new Map([
    ...manual,
    [publishing, src.replace(needle, `${needle}        if: \${{ false }}\n`)],
  ]);
  const { problems } = await validateManual(conditional);
  assert.ok(
    problems.some((p) => /archive staging step must run unconditionally/.test(p)),
    JSON.stringify(problems),
  );
});
