/**
 * Focused tests for `@maquinista-dev/manifold/tools`'s mathematics check
 * No install, no build: the pages are
 * pages are synthetic, shaped like rehype-katex's output on the pinned KaTeX.
 * scripts/check-project-site.mjs proves the same guards against real builds.
 *
 * Every negative case is written to trip exactly one guard, and is run twice:
 * with every guard on it must be reported by that guard, and with that guard
 * switched off it must pass unreported. So each guard is shown to be the thing
 * that catches its case, not a bystander.
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { CODE_COPY_SCRIPT, CODE_COPY_SCRIPT_ATTR } from '@maquinista-dev/manifold/themes';
import { MATH_GUARDS as GUARDS, fontUrls, mathFindings, stylesheetLinks, typesetFormulas, withoutFormulas } from '@maquinista-dev/manifold/tools';

const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** One formula as rehype-katex writes it: MathML with the TeX annotation, then the drawn HTML. */
function katex(tex, { display = false, mathml = true, drawn = true } = {}) {
  const ml = mathml
    ? `<span class="katex-mathml"><math xmlns="http://www.w3.org/1998/Math/MathML"${display ? ' display="block"' : ''}><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">${escape(tex)}</annotation></semantics></math></span>`
    : '';
  const html = drawn ? '<span class="katex-html" aria-hidden="true"><span class="base"><span class="mord">x</span></span></span>' : '';
  const span = `<span class="katex">${ml}${html}</span>`;
  return display ? `<span class="katex-display">${span}</span>` : span;
}

const CSS_HREF = '/_astro/page.css';
const FONT = '/_astro/KaTeX_Main-Regular.abc.woff2';
const CSS = `.katex{font:normal 1.21em KaTeX_Main,serif}@font-face{font-family:KaTeX_Main;src:url(${FONT}) format("woff2"),url(data:font/woff2;base64,AAAA) format("woff2")}`;

const EXPECTED = [{ tex: 'a < b' }, { tex: '\\frac{k_{i}}{r}', display: true }];
const LITERALS = [{ text: 'costs $60 today' }, { text: 'cost $5 and $9' }, { code: 'echo "$HOME"' }];

function page({ head = `<link rel="stylesheet" href="${CSS_HREF}">`, body } = {}) {
  const content =
    body ??
    `<p>Inline ${katex('a < b')} here.</p>${katex('\\frac{k_{i}}{r}', { display: true })}` +
      '<p>A disk costs $60 today.</p><p>Two cost $5 and $9.</p>' +
      '<pre><code><span>echo</span><span> "</span><span>$HOME</span><span>"</span></code></pre>';
  return `<html><head>${head}<script type="application/ld+json">{}</script></head><body><article data-authored-content>${content}</article></body></html>`;
}

const SOURCE = 'Inline $a < b$ here.\n\n$$\n\\frac{k_{i}}{r}\n$$\n\nA disk costs $60 today.\n';

function check(overrides = {}) {
  return mathFindings({
    where: 'manual/x',
    html: page(),
    expected: EXPECTED.map((f) => ({ tex: f.tex, display: f.display === true })),
    literals: LITERALS,
    stylesheets: new Map([[CSS_HREF, CSS]]),
    emitted: (path) => path === FONT || path === CSS_HREF,
    sources: [{ where: 'x.mdx', text: SOURCE }],
    ...overrides,
  });
}

const guardsOf = (findings) => [...new Set(findings.map((f) => /\((\w+)\)/.exec(f.guideline)[1]))].sort();

describe('typeset-math: the extractors', () => {
  test('reads TeX, display mode and both halves of each formula, in order', () => {
    const formulas = typesetFormulas(page());
    assert.deepEqual(formulas, [
      { tex: 'a < b', display: false, mathml: true, drawn: true },
      { tex: '\\frac{k_{i}}{r}', display: true, mathml: true, drawn: true },
    ]);
  });
  test('withoutFormulas leaves the prose and removes nested formula markup', () => {
    const rest = withoutFormulas(page());
    assert.doesNotMatch(rest, /katex"|annotation|<math/);
    assert.match(rest, /Inline\s+here/);
  });
  test('stylesheet links split local from remote; font urls come out unquoted', () => {
    assert.deepEqual(stylesheetLinks('<link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="https://cdn.example/k.css"><link rel="stylesheet" href="//cdn.example/k.css">'), {
      local: ['/a.css'],
      remote: ['https://cdn.example/k.css', '//cdn.example/k.css'],
    });
    assert.deepEqual(fontUrls('@font-face{src:url("/f.woff2"),url(\'/g.woff\')}.x{background:url(/not-a-font.png)}'), ['/f.woff2', '/g.woff']);
  });
});

describe('typeset-math: positive controls', () => {
  test('a correct page has no finding', () => {
    assert.deepEqual(check(), []);
  });
  test('a page with no mathematics and no expectations has no finding, and needs no KaTeX stylesheet', () => {
    assert.deepEqual(check({ html: page({ head: '', body: '<p>Prices: $5 and $9.</p>' }), expected: [], literals: [{ text: '$5 and $9' }] }), []);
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
  [
    'the typesetter removed: formulas left as language-math code',
    'instances',
    {
      html: page({
        body: '<p>Inline <code class="language-math math-inline">a &lt; b</code>.</p><pre><code class="language-math math-display">\\frac{k_{i}}{r}</code></pre><p>A disk costs $60 today.</p><p>Two cost $5 and $9.</p><pre><code>echo "$HOME"</code></pre>',
      }),
    },
  ],
  ['an expected formula absent from the page', 'instances', { expected: [...EXPECTED.map((f) => ({ tex: f.tex, display: f.display === true })), { tex: 'z', display: false }], sources: [{ where: 'x.mdx', text: `${SOURCE}\nAnd $z$.\n` }] }],
  ['a formula typeset in the wrong display mode', 'instances', { expected: [{ tex: 'a < b', display: true }, { tex: '\\frac{k_{i}}{r}', display: true }] }],
  [
    'dollar signs typeset as a formula that nobody wrote',
    'instances',
    { html: page().replace('<p>A disk costs $60 today.</p>', `<p>A disk costs $60 today.</p><p>${katex('5 and ')}</p>`) },
  ],
  ['KaTeX output without MathML (output: "html")', 'instances', { html: page().replace(katex('a < b'), katex('a < b', { mathml: false })), expected: [{ tex: '\\frac{k_{i}}{r}', display: true }] }],
  ['invalid TeX published as a katex-error', 'errors', { html: page().replace('</article>', '<p><span class="katex-error" title="ParseError">\\frac{1}{</span></p></article>') }],
  ['currency no longer rendered as text', 'literals', { html: page().replace('A disk costs $60 today.', 'A disk is cheap.') }],
  ['a code example no longer rendered as code', 'literals', { html: page().replace(/<pre><code>[\s\S]*?<\/code><\/pre>/, '<p>echo "$HOME"</p>') }],
  ['the KaTeX stylesheet not linked', 'stylesheet', { html: page({ head: '' }) }],
  ['a stylesheet linked from another origin', 'stylesheet', { html: page({ head: `<link rel="stylesheet" href="${CSS_HREF}"><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex/dist/katex.min.css">` }) }],
  ['a font the build did not emit', 'fonts', { emitted: (path) => path === CSS_HREF }],
  ['a font from another origin', 'fonts', { stylesheets: new Map([[CSS_HREF, CSS.replace(FONT, 'https://cdn.example/KaTeX_Main-Regular.woff2')]]) }],
  ['a client-side renderer script', 'scripts', { html: page().replace('</body>', '<script src="/_astro/katex.js"></script></body>') }],
  ['a tampered canonical copy-code script', 'scripts', { html: page().replace('</body>', `<script ${CODE_COPY_SCRIPT_ATTR}>${CODE_COPY_SCRIPT}\n/* tampered */</script></body>`) }],
  ['a copy-code marker carrying a src attribute', 'scripts', { html: page().replace('</body>', `<script ${CODE_COPY_SCRIPT_ATTR} src="/_astro/katex.js">${CODE_COPY_SCRIPT}</script></body>`) }],
  ['a copy-code marker carrying an event handler attribute', 'scripts', { html: page().replace('</body>', `<script ${CODE_COPY_SCRIPT_ATTR} onload="x()">${CODE_COPY_SCRIPT}</script></body>`) }],
  ['a source surface that lost the authored TeX', 'sources', { sources: [{ where: 'x.mdx', text: SOURCE.replace('\\frac{k_{i}}{r}', '(k_i)/r') }] }],
];

describe('typeset-math: negative controls, each caught by its own guard', () => {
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
