/**
 * Focused tests for `@maquinista-dev/manifold/tools`'s diagram check
 * No install, no build, no browser: the
 * pages are synthetic, shaped like the fixture's Diagram components, and the
 * SVGs are the plain file and #24's Mermaid output (kept as a test input). scripts/check-project-site.mjs proves
 * the same guards against real builds.
 *
 * Every negative case is written to trip exactly one guard, and is run twice:
 * with every guard on it must be reported by that guard, and with that guard
 * switched off it must pass unreported. So each guard is shown to be the thing
 * that catches its case, not a bystander.
 *
 * The provenance block runs over the committed fixture itself: the manifest
 * must be current for the files in the repository. Every input of a Typst
 * figure (#34) is local, so that is the whole of the generation gate.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { CODE_COPY_SCRIPT, CODE_COPY_SCRIPT_ATTR } from '@maquinista-dev/manifold/themes';
import {
  DIAGRAM_GUARDS as GUARDS,
  PACKAGED_NORMALIZER_ID,
  TYPST_FLAGS,
  canonicalJson,
  diagramFigures,
  diagramFindings,
  packagedNormalizerBytes,
  svgAssetFindings,
  typstProvenanceFindings,
} from '@maquinista-dev/manifold/tools';

const FIXTURE = resolve(fileURLToPath(import.meta.url), '..', '..', '..', 'examples', 'project-site');
const fixture = (path) => readFileSync(join(FIXTURE, path));
// The Mermaid output #24 committed, kept as a test input after #34 moved the
// fixture to Typst: it is the realistic SVG with a <style> that the assets
// guard's stylesheet controls below are written against.
const MERMAID_SVG = readFileSync(resolve(fileURLToPath(import.meta.url), '..', 'fixtures', 'mermaid', 'backup-flow.svg'), 'utf8');
const PLAIN_SVG = fixture('public/diagrams/retention-window.svg').toString('utf8');

const EXPECTED = [
  { src: '/diagrams/plain.svg', alt: 'Plain alt', caption: 'Plain caption', description: 'Plain description.' },
  { src: '/diagrams/flow.svg', alt: 'Flow alt', caption: 'Flow caption', description: 'Flow description, in two sentences. The second.' },
];

function figure({ src, alt, caption, description }, { altAttr = ` alt="${alt}"`, describedBy = ` aria-describedby="d-${src.slice(10, -4)}"`, id = `d-${src.slice(10, -4)}`, captionText = caption, descriptionText = description } = {}) {
  return `<figure class="x" data-component="Diagram"><img src="${src}"${altAttr}${describedBy} loading="lazy"><figcaption>${captionText}</figcaption><p id="${id}">${descriptionText}</p></figure>`;
}

function page(content = EXPECTED.map((d) => figure(d)).join('<p>Between.</p>'), head = '') {
  return `<html><head>${head}<script type="application/ld+json">{}</script></head><body><article data-authored-content><p>Intro.</p>${content}</article></body></html>`;
}

const ASSETS = new Map([
  ['/diagrams/plain.svg', PLAIN_SVG],
  ['/diagrams/flow.svg', MERMAID_SVG],
]);
const FALLBACKS = EXPECTED.map((d) => `[diagram: ${d.caption}] ${d.description}`);
const MACHINE = [
  { where: 'llms-full.txt', text: `# Page\n\n${FALLBACKS.join('\n\n')}\n`, must: FALLBACKS },
  { where: 'page.mdx', text: EXPECTED.map((d) => `<Diagram src="${d.src}" alt="${d.alt}" />`).join('\n'), must: EXPECTED.map((d) => `src="${d.src}"`) },
];

function check(overrides = {}) {
  return diagramFindings({ where: 'manual/x', html: page(), expected: EXPECTED, asset: (path) => ASSETS.get(path), machine: MACHINE, ...overrides });
}

const guardsOf = (findings) => [...new Set(findings.map((f) => /\((\w+)\)/.exec(f.guideline)[1]))].sort();
const withAsset = (path, text) => (p) => (p === path ? text : ASSETS.get(p));

describe('diagrams: the extractors', () => {
  test('reads each Diagram figure: its image attributes and caption, in order', () => {
    const figures = diagramFigures(page());
    assert.deepEqual(
      figures.map((f) => [f.img.src, f.img.alt, f.img['aria-describedby'], f.caption, f.inlineSvg]),
      [
        ['/diagrams/plain.svg', 'Plain alt', 'd-plain', 'Plain caption', false],
        ['/diagrams/flow.svg', 'Flow alt', 'd-flow', 'Flow caption', false],
      ],
    );
  });
  test('the SVGs these tests use are inert: #24\'s Mermaid output and the plain file', () => {
    assert.deepEqual(svgAssetFindings(MERMAID_SVG), []);
    assert.deepEqual(svgAssetFindings(PLAIN_SVG), []);
    // Mermaid output does carry a stylesheet: the reason it is never inlined.
    assert.match(MERMAID_SVG, /<style>/);
  });
  test('canonical JSON sorts keys at every level, so a recorded list compares regardless of key order', () => {
    assert.equal(canonicalJson({ b: 1, a: { d: [1, { f: 1, e: 2 }], c: null } }), '{"a":{"c":null,"d":[1,{"e":2,"f":1}]},"b":1}');
  });
});

describe('diagrams: positive controls', () => {
  test('a correct page has no finding', () => {
    assert.deepEqual(check(), []);
  });
  test('a page with no diagrams and no expectations has no finding', () => {
    assert.deepEqual(check({ html: page('<p>Only text.</p>'), expected: [], machine: [] }), []);
  });
  test('the exact canonical theme copy-code script is admitted alongside JSON-LD', () => {
    const html = page().replace('</body>', `<script ${CODE_COPY_SCRIPT_ATTR}>${CODE_COPY_SCRIPT}</script></body>`);
    assert.deepEqual(check({ html }), []);
  });
  test('the existing normalized JSON-LD exemption is preserved verbatim', () => {
    const html = page().replace('</body>', '<script type=" APPLICATION/LD+JSON " src="/legacy.json"></script></body>');
    assert.deepEqual(check({ html }), []);
  });
});

/**
 * [name, guard, overrides]: each mutation must be reported by `guard` and by
 * no other guard, and must go unreported with `guard` switched off.
 */
const NEGATIVES = [
  ['an expected diagram absent from the page', 'instances', { html: page(figure(EXPECTED[0])) , machine: [] , expected: EXPECTED }],
  ['a diagram nobody listed', 'instances', { html: page(EXPECTED.map((d) => figure(d)).join('') + figure({ ...EXPECTED[0], src: '/diagrams/plain.svg' }, { id: 'd-other', describedBy: ' aria-describedby="d-other"' })), asset: (p) => ASSETS.get(p) }],
  ['the image has no alt (no accessible name)', 'accessibility', { html: page(figure(EXPECTED[0], { altAttr: '' }) + figure(EXPECTED[1])) }],
  ['the image has an empty alt', 'accessibility', { html: page(figure(EXPECTED[0], { altAttr: ' alt=""' }) + figure(EXPECTED[1])) }],
  ['the alt differs from the authored one (a variant rewording only the attribute)', 'accessibility', { html: page(figure({ ...EXPECTED[0], alt: 'A diagram' }) + figure(EXPECTED[1])) }],
  ['the caption differs', 'accessibility', { html: page(figure(EXPECTED[0], { captionText: 'Another caption' }) + figure(EXPECTED[1])) }],
  ['no aria-describedby (no accessible description)', 'accessibility', { html: page(figure(EXPECTED[0], { describedBy: '' }) + figure(EXPECTED[1])) }],
  ['aria-describedby names an element with other text', 'accessibility', { html: page(figure(EXPECTED[0], { descriptionText: 'Something else.' }) + figure(EXPECTED[1])) }],
  ['two diagrams share one description id', 'accessibility', { html: page(figure(EXPECTED[0], { id: 'shared', describedBy: ' aria-describedby="shared"' }) + figure(EXPECTED[1], { id: 'shared', describedBy: ' aria-describedby="shared"' })) }],
  ['an inline <svg> in authored content', 'inline', { html: page(EXPECTED.map((d) => figure(d)).join('') + '<p><svg viewBox="0 0 1 1"><rect width="1" height="1"/></svg></p>') }],
  ['a Mermaid code block published as code', 'unrendered', { html: page(EXPECTED.map((d) => figure(d)).join('') + '<pre class="astro-code" data-language="mermaid"><code>flowchart LR</code></pre>') }],
  ['a diagram file the build did not emit', 'assets', { asset: withAsset('/diagrams/flow.svg', undefined) }],
  ['a diagram from another origin', 'assets', { html: page(figure(EXPECTED[0]) + figure({ ...EXPECTED[1], src: 'https://cdn.example/flow.svg' }, { id: 'd-flow', describedBy: ' aria-describedby="d-flow"' })), expected: [EXPECTED[0], { ...EXPECTED[1], src: 'https://cdn.example/flow.svg' }], machine: [] }],
  ['an SVG with a script', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('</svg>', '<script>alert(1)</script></svg>')) }],
  ['an SVG with foreignObject', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('</svg>', '<foreignObject><div>x</div></foreignObject></svg>')) }],
  ['an SVG that fetches through url()', 'assets', { asset: withAsset('/diagrams/flow.svg', MERMAID_SVG.replace('<style>', '<style>.x{background:url(https://tracker.invalid/p.png)}')) }],
  ['an SVG with an event handler', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('<svg ', '<svg onload="x()" ')) }],
  ['an SVG with an external link', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('</svg>', '<a href="https://elsewhere.invalid/"><text>x</text></a></svg>')) }],
  ['an SVG with a namespace-qualified script', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('</svg>', '<s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script></svg>')) }],
  ['an SVG with a single-quoted external link', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('</svg>', "<a href='https://elsewhere.invalid/'><text>x</text></a></svg>")) }],
  ['an SVG whose href is spelled with a character reference', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('<title', '<text href="&#104;ttps://elsewhere.invalid/">x</text><title')) }],
  ['an SVG whose stylesheet spells url( with a CSS escape', 'assets', { asset: withAsset('/diagrams/flow.svg', MERMAID_SVG.replace('<style>', '<style>.x{background:\\75 rl(https://tracker.invalid/p.png)}')) }],
  ['an SVG with a single-quoted url() in a presentation attribute', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('<rect ', "<rect fill='url(https://tracker.invalid/p.svg#g)' ")) }],
  ['an SVG whose <style> splits @import with an XML comment', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('</svg>', '<style>@im<!-- split -->port "https://svg-review.invalid/probe.css";</style></svg>')) }],
  ['an SVG whose <style> splits url( with an XML comment', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('</svg>', '<style>rect{fill:u<!-- split -->rl(https://svg-review.invalid/probe.svg#g)}</style></svg>')) }],
  ['an SVG whose <style> splits @import with a nested element', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('</svg>', '<style>@im<g/>port "https://svg-review.invalid/probe.css";</style></svg>')) }],
  ['an SVG whose <style> hides url() after a nested element closes', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('</svg>', '<style><g></g>rect{fill:url(https://svg-review.invalid/probe.svg#g)}</style></svg>')) }],
  ['an SVG whose stylesheet splits url( with a CSS comment', 'assets', { asset: withAsset('/diagrams/flow.svg', MERMAID_SVG.replace('<style>', '<style>.x{fill:u/**/rl(https://tracker.invalid/p.svg#g)}')) }],
  ['an SVG with a DOCTYPE and entity declarations', 'assets', { asset: withAsset('/diagrams/plain.svg', `<!DOCTYPE svg [<!ENTITY x "y">]>${PLAIN_SVG}`) }],
  ['an SVG with a CDATA section', 'assets', { asset: withAsset('/diagrams/flow.svg', MERMAID_SVG.replace('<style>', '<style><![CDATA[.x{}]]>')) }],
  ['an SVG with an element outside the subset (<use>)', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('</svg>', '<use href="#retention-title"/></svg>')) }],
  ['an SVG with an unquoted attribute (not readable as XML)', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace('<g ', '<g data-x=1 ')) }],
  ['an SVG with no namespace (does not load as an image)', 'assets', { asset: withAsset('/diagrams/plain.svg', PLAIN_SVG.replace(' xmlns="http://www.w3.org/2000/svg"', '')) }],
  ['a client-side renderer script', 'scripts', { html: page().replace('</body>', '<script src="/_astro/mermaid.js"></script></body>') }],
  ['a tampered canonical copy-code script', 'scripts', { html: page().replace('</body>', `<script ${CODE_COPY_SCRIPT_ATTR}>${CODE_COPY_SCRIPT};</script></body>`) }],
  ['a copy-code marker carrying a src attribute', 'scripts', { html: page().replace('</body>', `<script ${CODE_COPY_SCRIPT_ATTR} src="/_astro/mermaid.js">${CODE_COPY_SCRIPT}</script></body>`) }],
  ['a copy-code marker carrying an event handler attribute', 'scripts', { html: page().replace('</body>', `<script ${CODE_COPY_SCRIPT_ATTR} onload="x()">${CODE_COPY_SCRIPT}</script></body>`) }],
  ['/llms-full.txt without a diagram\'s text fallback', 'sources', { machine: [{ ...MACHINE[0], text: FALLBACKS[0] }, MACHINE[1]] }],
  ['a raw source that lost the diagram reference', 'sources', { machine: [MACHINE[0], { ...MACHINE[1], text: '<Diagram src="/diagrams/plain.svg" />' }] }],
];

describe('diagrams: negative controls, each caught by its own guard', () => {
  test('every guard has at least one negative control', () => {
    assert.deepEqual([...new Set(NEGATIVES.map(([, guard]) => guard))].sort(), [...GUARDS].sort());
  });
  for (const [name, guard, overrides] of NEGATIVES) {
    test(`${name} → ${guard}`, () => {
      const findings = check(overrides);
      assert.deepEqual(guardsOf(findings), [guard], JSON.stringify(findings, null, 2));
      assert.deepEqual(check({ ...overrides, skip: [guard] }), [], `with the ${guard} guard off, the case must go unreported`);
    });
  }
});

describe('diagrams: the two delivery mistakes the recipe exists to prevent', () => {
  test('an inlined Mermaid <svg> instead of the image fails, and its <style> is why', () => {
    const inlined = page(figure(EXPECTED[0]) + `<figure data-component="Diagram">${MERMAID_SVG}<figcaption>${EXPECTED[1].caption}</figcaption><p id="d-flow">${EXPECTED[1].description}</p></figure>`);
    const findings = check({ html: inlined });
    assert.deepEqual(guardsOf(findings), ['inline', 'instances'], JSON.stringify(findings, null, 2));
    assert.ok(findings.some((f) => /holds no <img> \(it inlines an <svg>\)/.test(f.detail)));
    assert.deepEqual(check({ html: inlined, skip: ['inline', 'instances'] }), []);
  });
  test('a page with only an unrendered Mermaid code block fails twice: no diagram, and code left behind', () => {
    const code = page('<pre class="astro-code" data-language="mermaid"><code><span>flowchart LR</span></code></pre>');
    const findings = check({ html: code, expected: [EXPECTED[1]], machine: [] });
    assert.deepEqual(guardsOf(findings), ['instances', 'unrendered'], JSON.stringify(findings, null, 2));
  });
});

// --- Provenance -------------------------------------------------------------

const PROVENANCE = JSON.parse(fixture('diagrams/provenance.json'));
const built = (path) => fixture(`public/${path}`);
const clone = (value) => JSON.parse(JSON.stringify(value));
const edited = (value, edit) => {
  const copy = clone(value);
  edit(copy);
  return copy;
};

// --- Typst provenance (#34) ---------------------------------------------------

const FIGURES = JSON.parse(fixture('figures/figures.json'));
const LOCK = JSON.parse(fixture('figures/lock.json'));
const TYPST = PROVENANCE.typst;
const projectFile = (path) => {
  try {
    return fixture(path);
  } catch {
    return undefined;
  }
};

function typst(overrides = {}) {
  return typstProvenanceFindings({ spec: FIGURES, lock: LOCK, provenance: TYPST, read: projectFile, emitted: built, ...overrides });
}

describe('diagrams: Typst provenance', () => {
  test('the committed typst provenance is current for the committed sources, theme, flattener, lock and outputs', () => {
    assert.deepEqual(typst(), []);
  });
  test('the manifest records every figure kind, the locked compiler and the isolation flags', () => {
    assert.deepEqual([...new Set(TYPST.figures.map((f) => f.kind))].sort(), ['cetz', 'cetz-plot', 'diagraph', 'fletcher']);
    assert.equal(TYPST.generator.version, LOCK.typst.version);
    assert.equal(TYPST.generator.binarySha256, LOCK.typst.platforms[TYPST.generator.platform].binarySha256);
    assert.deepEqual(TYPST.generator.flags, TYPST_FLAGS);
    for (const f of TYPST.figures) assert.deepEqual(svgAssetFindings(fixture(f.output).toString('utf8')), [], f.output);
    // Typst's own --deps list: each figure read its source and the theme, and nothing else local.
    for (const f of TYPST.figures) assert.deepEqual(f.inputs.map((i) => i.path).sort(), [f.source, 'figures/theme.typ'].sort(), f.name);
  });
  const edit = (path, extra) => (p) => (p === path ? Buffer.concat([projectFile(p), Buffer.from(extra)]) : projectFile(p));
  const STALE = [
    ['a figure source edited after the build', { read: edit('figures/job-states.typ', '\n// edit\n') }, /job-states: source figures\/job-states\.typ changed since the figures were built \(stale provenance\) — run manifold figures build/],
    ['the theme edited after the build', { read: edit('figures/theme.typ', '\n// edit\n') }, /figures\/theme\.typ: the theme changed since the figures were built/],
    ['the packaged flattener edited after the build', { normalizerBytes: Buffer.concat([packagedNormalizerBytes(), Buffer.from('\n// edit\n')]) }, new RegExp(`${PACKAGED_NORMALIZER_ID.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}: the normalizer changed since the figures were built`)],
    ['a font relocked after the build', { lock: edited(LOCK, (l) => { l.fonts[0].sha256 = '0'.repeat(64); }) }, /figures\/lock\.json: the fonts changed since the figures were built/],
    ['a package relocked after the build', { lock: edited(LOCK, (l) => { l.packages[0].treeSha256 = '0'.repeat(64); }) }, /figures\/lock\.json: the vendored packages changed since the figures were built/],
    ['another Typst version locked', { lock: edited(LOCK, (l) => { l.typst.version = '0.15.1'; }) }, /records typst 0\.14\.2, figures\/lock\.json locks 0\.15\.1/],
    ['a binary that is not the locked one', { provenance: edited(TYPST, (p) => { p.generator.binarySha256 = '0'.repeat(64); }) }, /is not the locked linux-x64 binary|is not the locked [a-z]+-[a-z0-9]+ binary/],
    ['a platform the lock does not name', { provenance: edited(TYPST, (p) => { p.generator.platform = 'win32-x64'; }) }, /records the platform win32-x64, which figures\/lock\.json does not lock/],
    ['a compile without the isolation flags', { provenance: edited(TYPST, (p) => { p.generator.flags = ['--format', 'svg']; }) }, /records the compile flags/],
    ['a compile not recorded as offline', { provenance: edited(TYPST, (p) => { delete p.generator.offline; }) }, /does not record an offline compile/],
    ['a committed figure altered', { read: edit('public/diagrams/architecture.svg', ' ') }, /output public\/diagrams\/architecture\.svg is not the built file/],
    ['a built figure missing', { emitted: (p) => (p === 'diagrams/snapshot-usage.svg' ? undefined : built(p)) }, /public\/diagrams\/snapshot-usage\.svg was not emitted by the build/],
    ['a figure listed but never built', { spec: edited(FIGURES, (s) => { s.figures.push({ name: 'extra', kind: 'cetz', source: 'figures/extra.typ', output: 'public/diagrams/extra.svg' }); }) }, /extra: has no provenance — run manifold figures build/],
    ['a provenance entry nobody lists', { spec: edited(FIGURES, (s) => { s.figures.pop(); }) }, /records the figure retention-sets, which figures\/figures\.json does not list/],
    ['no typst section', { provenance: undefined }, /has no typst section — run manifold figures build/],
    ['a data file the figure read changed after the build', { provenance: edited(TYPST, (p) => { p.figures.find((f) => f.name === 'architecture').inputs.push({ path: 'figures/label.txt', sha256: '0'.repeat(64) }); }), read: (p) => (p === 'figures/label.txt' ? Buffer.from('a different label\n') : projectFile(p)) }, /architecture: input figures\/label\.txt changed since the figures were built \(stale provenance\)/],
    ['a read input that is gone', { provenance: edited(TYPST, (p) => { p.figures.find((f) => f.name === 'architecture').inputs.push({ path: 'figures/gone.typ', sha256: '0'.repeat(64) }); }) }, /architecture: input figures\/gone\.typ is missing/],
    ['no recorded read inputs', { provenance: edited(TYPST, (p) => { delete p.figures.find((f) => f.name === 'architecture').inputs; }) }, /architecture: provenance records no read inputs/],
  ];
  for (const [name, overrides, expected] of STALE) {
    test(`${name} is reported`, () => {
      const findings = typst(overrides);
      assert.ok(findings.length > 0 && findings.every((f) => f.guideline === 'Diagrams (provenance)'), JSON.stringify(findings, null, 2));
      assert.ok(findings.some((f) => expected.test(`${f.where}: ${f.detail}`)), JSON.stringify(findings, null, 2));
    });
  }
  test('the manifest holds the typst section only: the Mermaid sandbox record is gone with its route', () => {
    assert.deepEqual(Object.keys(PROVENANCE), ['typst']);
    assert.ok(!TYPST.figures.some((f) => f.source.endsWith('.mmd')));
  });
});
