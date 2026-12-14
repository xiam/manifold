/**
 * Focused tests for `@maquinista-dev/manifold/tools`'s local-image check
 * No install, no build: the pages are
 * synthetic, shaped like Astro's output for a Markdown image and for the
 * fixture's Figure components, and the SVG files are the committed ones.
 * scripts/check-project-site.mjs proves the same guards against real builds.
 *
 * As in diagrams.test.mjs, every negative case is written to trip exactly one
 * guard and is run twice: reported by that guard with every guard on, and
 * unreported with that guard switched off.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { CODE_COPY_SCRIPT, CODE_COPY_SCRIPT_ATTR } from '@maquinista-dev/manifold/themes';
import {
  IMAGE_GUARDS as GUARDS,
  emittedFrom,
  imageFindings,
  intrinsicSize,
  machineNeedles,
  pageImages,
  srcsetCandidates,
} from '@maquinista-dev/manifold/tools';

const FIXTURE = resolve(fileURLToPath(import.meta.url), '..', '..', '..', 'examples', 'project-site');
const fixture = (path) => readFileSync(join(FIXTURE, path));
const IMAGES = 'src/content/manual/getting-started/images';
const RULE_SVG = fixture(`${IMAGES}/rule.svg`);
const LAYOUT_SVG = fixture(`${IMAGES}/snapshot-layout.svg`);

/** The first bytes of a PNG of the given size: all the size reader needs. */
function png(width, height) {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

const FALLBACK = ({ alt, caption }) => `[figure: ${caption}] ${alt}`;

const EXPECTED = [
  { kind: 'markdown', source: './images/shot.png', alt: 'Shot alt' },
  { kind: 'markdown', source: './images/rule.svg', decorative: true },
  { kind: 'markdown', source: './images/layout.svg', alt: 'Layout alt' },
  { kind: 'markdown', source: './images/rule.svg', decorative: true },
  { kind: 'figure', source: './images/chart.png', alt: 'Chart alt', caption: 'Chart caption' },
];

const URL = {
  shot: '/_astro/shot.Ab12-x_Cd34.webp',
  rule: '/_astro/rule.Ef56_Gh78.svg',
  layout: '/_astro/layout.Ij90_Kl12.svg',
  chart480: '/_astro/chart.Mn34_Op56.webp',
  chart960: '/_astro/chart.Mn34_Qr78.webp',
};
const ASSETS = new Map([
  [URL.shot, png(720, 220)],
  [URL.rule, RULE_SVG],
  [URL.layout, LAYOUT_SVG],
  [URL.chart480, png(480, 270)],
  [URL.chart960, png(960, 540)],
]);

const img = (src, { alt, width, height, extra = '' }) =>
  `<img${alt === null ? '' : ` alt="${alt}"`} loading="lazy" decoding="async"${width === null ? '' : ` width="${width}"`}${height === null ? '' : ` height="${height}"`} src="${src}"${extra}>`;

const MD = {
  shot: (o = {}) => `<p>${img(URL.shot, { alt: 'Shot alt', width: 720, height: 220, ...o })}</p>`,
  rule: (o = {}) => `<p>${img(URL.rule, { alt: '', width: 240, height: 12, ...o })}</p>`,
  layout: (o = {}) => `<p>${img(URL.layout, { alt: 'Layout alt', width: 480, height: 200, ...o })}</p>`,
};
const SRCSET = ` srcset="${URL.chart480} 480w, ${URL.chart960} 960w" sizes="(max-width: 48rem) 100vw, 46rem"`;
const figure = ({ alt = 'Chart alt', caption = 'Chart caption', src = URL.chart960, srcset = SRCSET, width = 960, height = 540, inner } = {}) =>
  `<figure class="hb-figure" data-component="Figure">${inner ?? `<img src="${src}"${srcset} alt="${alt}" loading="lazy" decoding="async" width="${width}" height="${height}">`}${caption === null ? '' : `<figcaption>${caption}</figcaption>`}</figure>`;

const CONTENT = [MD.shot(), MD.rule(), '<h2 id="where">Where</h2>', MD.layout(), MD.rule(), figure()];
const page = (parts = CONTENT, head = '') =>
  `<html><head>${head}<script type="application/ld+json">{}</script></head><body><article data-authored-content><p>Intro.</p>${parts.join('\n')}</article></body></html>`;
const replacing = (index, part) => page(CONTENT.map((p, i) => (i === index ? part : p)));

const NEEDLES = EXPECTED.map((image) => machineNeedles(image, FALLBACK));
const LLMS = `# Site\n\n![Shot alt](./images/shot.png)\n\n![](./images/rule.svg)\n\n![Layout alt](./images/layout.svg)\n\n[figure: Chart caption] Chart alt\n`;
const SOURCE = `import chart from './images/chart.png';\n\n![Shot alt](./images/shot.png)\n\n![](./images/rule.svg)\n\n![Layout alt](./images/layout.svg)\n\n<Figure src={chart} alt="Chart alt" caption="Chart caption" />\n`;
const MACHINE = [
  { where: 'llms-full.txt', text: LLMS, must: NEEDLES.flatMap((n) => n.llms) },
  { where: 'page.mdx', text: SOURCE, must: NEEDLES.flatMap((n) => n.source) },
];

function check(overrides = {}) {
  return imageFindings({ where: 'manual/x', html: page(), expected: EXPECTED, asset: (path) => ASSETS.get(path), machine: MACHINE, ...overrides });
}

const guardsOf = (findings) => [...new Set(findings.map((f) => /\((\w+)\)/.exec(f.guideline)[1]))].sort();
const withAsset = (path, bytes) => (p) => (p === path ? bytes : ASSETS.get(p));

describe('images: the readers', () => {
  test('reads the intrinsic size of PNG, WebP (lossy, lossless, extended), JPEG and SVG', () => {
    assert.deepEqual(intrinsicSize(fixture(`${IMAGES}/doctor-output.png`)), { format: 'png', width: 720, height: 220 });
    assert.deepEqual(intrinsicSize(fixture('src/content/manual/reference/images/usage-chart.png')), { format: 'png', width: 960, height: 540 });
    assert.deepEqual(intrinsicSize(LAYOUT_SVG), { format: 'svg', width: 480, height: 200 });
    assert.deepEqual(intrinsicSize(RULE_SVG), { format: 'svg', width: 240, height: 12 });
    assert.deepEqual(intrinsicSize(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 10"/>')), { format: 'svg', width: 30, height: 10 });

    const riff = (chunk, body) => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from(chunk), Buffer.alloc(4), body]);
    const lossy = Buffer.alloc(14);
    lossy.writeUInt16LE(960, 6);
    lossy.writeUInt16LE(540, 8);
    assert.deepEqual(intrinsicSize(riff('VP8 ', lossy)), { format: 'webp', width: 960, height: 540 });
    // VP8L: 14-bit width-1 and height-1, packed little-endian after the 0x2f signature.
    const [w, h] = [480 - 1, 270 - 1];
    const bits = w | (h << 14);
    const lossless = Buffer.from([0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >> 24) & 0xff, 0, 0, 0, 0, 0]);
    assert.deepEqual(intrinsicSize(riff('VP8L', lossless)), { format: 'webp', width: 480, height: 270 });
    const extended = Buffer.alloc(10);
    extended.writeUIntLE(720 - 1, 4, 3);
    extended.writeUIntLE(220 - 1, 7, 3);
    assert.deepEqual(intrinsicSize(riff('VP8X', extended)), { format: 'webp', width: 720, height: 220 });

    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0xdc, 0x02, 0xd0, 0x03, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(intrinsicSize(jpeg), { format: 'jpeg', width: 720, height: 220 });

    assert.equal(intrinsicSize(Buffer.from('GIF89a')), undefined, 'an unknown format is unreadable, so the caller fails closed');
  });
  test('an emitted file belongs to its source by stem, and an SVG stays SVG', () => {
    assert.ok(emittedFrom('./images/shot.png', URL.shot));
    assert.ok(emittedFrom('../getting-started/images/layout.svg', URL.layout));
    assert.ok(!emittedFrom('./images/shot.png', '/_astro/shots.Ab12_Cd34.webp'));
    assert.ok(!emittedFrom('./images/rule.svg', '/_astro/rule.Ef56_Gh78.webp'), 'a rasterised SVG is not the recipe');
    assert.ok(!emittedFrom('./images/shot.png', '/_astro/shot.Ab12_Cd34.svg'));
  });
  test('reads srcset candidates and the page images in order, skipping Diagram figures', () => {
    assert.deepEqual(srcsetCandidates(`${URL.chart480} 480w, ${URL.chart960} 960w`), [
      { url: URL.chart480, descriptor: '480w' },
      { url: URL.chart960, descriptor: '960w' },
    ]);
    const diagram = '<figure data-component="Diagram"><img src="/diagrams/x.svg" alt="x"><figcaption>x</figcaption></figure>';
    const images = pageImages(`${MD.shot()}${diagram}${figure()}`);
    assert.deepEqual(images.map((i) => [i.kind, i.img.src, i.caption]), [
      ['markdown', URL.shot, undefined],
      ['figure', URL.chart960, 'Chart caption'],
    ]);
  });
  test('machine needles: a Markdown image verbatim, a figure as its import, props and text fallback', () => {
    assert.deepEqual(machineNeedles(EXPECTED[1], FALLBACK), { source: ['![](./images/rule.svg)'], llms: ['![](./images/rule.svg)'] });
    assert.deepEqual(machineNeedles(EXPECTED[4], FALLBACK), {
      source: ["from './images/chart.png'", 'alt="Chart alt"', 'caption="Chart caption"'],
      llms: ['[figure: Chart caption] Chart alt'],
    });
  });
});

describe('images: positive controls', () => {
  test('a correct page — repeated and decorative images included — has no finding', () => {
    assert.deepEqual(check(), []);
  });
  test('a figure without srcset (one src at the file\'s own size) has no finding', () => {
    assert.deepEqual(check({ html: replacing(5, figure({ srcset: '' })) }), []);
  });
  test('a page with no images and no expectations has no finding', () => {
    assert.deepEqual(check({ html: page(['<p>Only text.</p>']), expected: [], machine: [] }), []);
  });
  test('diagram images are the diagram check\'s, not unexpected images', () => {
    const diagram = '<figure data-component="Diagram"><img src="/diagrams/x.svg" alt="x"><figcaption>x</figcaption></figure>';
    assert.deepEqual(check({ html: page([...CONTENT, diagram]) }), []);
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
  ['an expected image absent from the page', 'instances', { html: page(CONTENT.slice(0, 5)) }],
  ['an image nobody listed', 'instances', { html: page([...CONTENT, MD.shot()]) }],
  ['a figure written as a bare Markdown image', 'instances', { html: replacing(5, `<p>${img(URL.chart960, { alt: 'Chart alt', width: 960, height: 540 })}</p>`) }],
  ['an SVG rasterised by the pipeline (not the listed file\'s kind)', 'instances', { html: replacing(3, MD.layout().replace(URL.layout, '/_astro/layout.Ij90_Kl12.webp')), asset: withAsset('/_astro/layout.Ij90_Kl12.webp', png(480, 200)) }],
  ['a srcset candidate emitted from another file, while src is right', 'instances', { html: replacing(5, figure({ srcset: ` srcset="/_astro/shot.Ab12-x_Zz99.webp 480w, ${URL.chart960} 960w" sizes="100vw"` })), asset: withAsset('/_astro/shot.Ab12-x_Zz99.webp', png(480, 270)) }],
  ['a list entry both decorative and given alt text', 'instances', { expected: EXPECTED.map((e, i) => (i === 1 ? { ...e, alt: 'Rule' } : e)) }],
  ['a figure declared decorative', 'instances', { expected: EXPECTED.map((e, i) => (i === 4 ? { kind: 'figure', source: e.source, decorative: true, caption: e.caption } : e)), html: replacing(5, figure({ alt: '' })), machine: [] }],
  ['missing alt text: an informative image with alt=""', 'accessibility', { html: replacing(0, MD.shot({ alt: '' })) }],
  ['an informative image with no alt attribute', 'accessibility', { html: replacing(0, MD.shot({ alt: null })) }],
  ['a decorative image with no alt attribute (a missing alt, not an empty one)', 'accessibility', { html: replacing(1, MD.rule({ alt: null })) }],
  ['a decorative image given alt text', 'accessibility', { html: replacing(4, MD.rule({ alt: 'Rule' })) }],
  ['alt text that differs from the authored one (a variant rewording only the attribute)', 'accessibility', { html: replacing(3, MD.layout({ alt: 'A diagram' })) }],
  ['a figure whose caption replaced its alt text', 'accessibility', { html: replacing(5, figure({ alt: 'Chart caption' })) }],
  ['a figure with no caption', 'accessibility', { html: replacing(5, figure({ caption: null })) }],
  ['a figure whose caption differs', 'accessibility', { html: replacing(5, figure({ caption: 'Another caption' })) }],
  ['a figure holding two images', 'accessibility', { html: replacing(5, figure({ inner: `<img src="${URL.chart960}"${SRCSET} alt="Chart alt" width="960" height="540"><img src="${URL.chart960}" alt="" width="960" height="540">` })) }],
  ['an image with no width and height', 'dimensions', { html: replacing(0, MD.shot({ width: null, height: null })) }],
  ['a width and height in another ratio than the file', 'dimensions', { html: replacing(3, MD.layout({ height: 300 })) }],
  ['a srcset candidate whose w descriptor is not its width', 'dimensions', { html: replacing(5, figure({ srcset: ` srcset="${URL.chart480} 640w, ${URL.chart960} 960w" sizes="100vw"` })) }],
  ['a srcset candidate in another ratio', 'dimensions', { asset: withAsset(URL.chart480, png(480, 480)) }],
  ['a srcset with width descriptors and no sizes', 'dimensions', { html: replacing(5, figure({ srcset: ` srcset="${URL.chart480} 480w, ${URL.chart960} 960w"` })) }],
  ['an image file whose size cannot be read', 'dimensions', { asset: withAsset(URL.shot, Buffer.from('GIF89a')) }],
  ['an image file the build did not emit', 'assets', { asset: withAsset(URL.shot, undefined) }],
  ['a srcset candidate the build did not emit (src alone is not enough)', 'assets', { asset: withAsset(URL.chart480, undefined) }],
  ['an image from another origin', 'assets', { html: replacing(0, MD.shot().replace(URL.shot, `https://cdn.example${URL.shot}`)) }],
  ['an SVG image with a script', 'assets', { asset: withAsset(URL.layout, Buffer.from(LAYOUT_SVG.toString('utf8').replace('</svg>', '<script>alert(1)</script></svg>'))) }],
  ['a client script on a page with images', 'scripts', { html: page().replace('</body>', '<script src="/_astro/lightbox.js"></script></body>') }],
  ['a tampered canonical copy-code script', 'scripts', { html: page().replace('</body>', `<script ${CODE_COPY_SCRIPT_ATTR}>${CODE_COPY_SCRIPT}\n</script></body>`) }],
  ['a copy-code marker carrying a src attribute', 'scripts', { html: page().replace('</body>', `<script ${CODE_COPY_SCRIPT_ATTR} src="/_astro/lightbox.js">${CODE_COPY_SCRIPT}</script></body>`) }],
  ['a copy-code marker carrying an event handler attribute', 'scripts', { html: page().replace('</body>', `<script ${CODE_COPY_SCRIPT_ATTR} onload="x()">${CODE_COPY_SCRIPT}</script></body>`) }],
  ['a raw source that lost an image reference', 'sources', { machine: [MACHINE[0], { ...MACHINE[1], text: SOURCE.replace('![Layout alt](./images/layout.svg)', '') }] }],
  ['a raw source whose decorative image gained alt text the page does not show', 'sources', { machine: [MACHINE[0], { ...MACHINE[1], text: SOURCE.replace('![](./images/rule.svg)', '![Rule](./images/rule.svg)') }] }],
  ['/llms-full.txt without a figure\'s text fallback', 'sources', { machine: [{ ...MACHINE[0], text: LLMS.replace('[figure: Chart caption] Chart alt', '') }, MACHINE[1]] }],
];

describe('images: negative controls, each caught by its own guard', () => {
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

describe('images: missing alt text and decorative alt text', () => {
  test('the same alt="" passes where the list declares the image decorative, and fails where it does not', () => {
    const asDecorative = EXPECTED.map((e, i) => (i === 0 ? { kind: 'markdown', source: e.source, decorative: true } : e));
    const html = replacing(0, MD.shot({ alt: '' }));
    const decorativeMachine = MACHINE.map((m) => ({ ...m, text: m.text.replace('![Shot alt]', '![]'), must: m.must.map((n) => n.replace('![Shot alt]', '![]')) }));
    assert.deepEqual(check({ html, expected: asDecorative, machine: decorativeMachine }), []);
    const findings = check({ html });
    assert.ok(findings.some((f) => /has empty alt text but is not declared decorative — the alt text is missing/.test(f.detail)), JSON.stringify(findings, null, 2));
  });
  test('an image listed with neither alt text nor a decorative declaration is refused by the list check', () => {
    const findings = check({ expected: EXPECTED.map((e, i) => (i === 0 ? { kind: 'markdown', source: e.source } : e)) });
    assert.ok(findings.some((f) => /has no alt text and is not declared decorative/.test(f.detail)), JSON.stringify(findings, null, 2));
  });
});
