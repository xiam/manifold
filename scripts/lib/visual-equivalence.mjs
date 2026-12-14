/**
 * The flattener's visual-equivalence contract: does
 * `flattenSvg` (`@maquinista-dev/manifold/tools`) draw the same figure it was
 * given?
 *
 * The definition is fixed, so the count is deterministic and a reviewer can
 * reproduce it:
 *
 *   rasterizer   @resvg/resvg-js 2.6.2 (an exact root devDependency, used
 *                only here), white background, fitTo width 1000, no system
 *                fonts, the site's vendored figures/fonts/ only
 *   metric       a pixel is changed when |ΔR| + |ΔG| + |ΔB| between the
 *                before- and after-flatten renders exceeds 24
 *   limits       fletcher, cetz-plot, cetz: 0 changed pixels; diagraph: at
 *                most 2.5 % (the Graphviz layer stops being an intermediate
 *                bitmap, so its anti-aliasing changes)
 *
 * And three structural controls, independent of the pixel limit, so the
 * tolerance cannot hide a regression:
 *
 *   labels     each document scope (the file, then each embedded SVG) holds
 *              as many glyph groups after as it had <use> glyph references
 *              before: a lost label fails even when few pixels change
 *   geometry   each nested <svg> that replaces a diagraph <image> has exactly
 *              that image's x, y, width and height and the decoded body's
 *              viewBox
 *   clipping   outside the box of every replaced <image>, the two renders
 *              differ in 0 pixels: any anti-aliasing difference stays inside
 *
 * Every finding names its control. Mutation helpers at the bottom break a
 * flattened file in the three ways the contract exists to catch; the focused
 * tests (scripts/test/visual-equivalence.test.mjs) and the real-compiler
 * acceptance (scripts/check-project-site.mjs) both require each to fail.
 */

import { Resvg } from '@resvg/resvg-js';

import { GLYPH_CLASS, attr, decodeXml, parseXml } from '@maquinista-dev/manifold/tools';

export const RASTERIZER = { package: '@resvg/resvg-js', version: '2.6.2' };
export const WIDTH = 1000;
export const CHANNEL_THRESHOLD = 24;

/** Allowed share of changed pixels, per figure kind. */
export const LIMITS = { fletcher: 0, 'cetz-plot': 0, cetz: 0, diagraph: 0.025 };

export const CONTROLS = ['pixels', 'labels', 'geometry', 'clipping'];

/** The pinned rendering options. `fontDir` is the site's figures/fonts/. */
export const renderOptions = (fontDir) => ({
  background: 'white',
  fitTo: { mode: 'width', value: WIDTH },
  font: { loadSystemFonts: false, fontDirs: [fontDir], defaultFontFamily: 'DejaVu Sans' },
});

/** Render an SVG to RGBA pixels with the pinned rasterizer and options. */
export function render(svg, fontDir) {
  const image = new Resvg(svg, renderOptions(fontDir)).render();
  return { width: image.width, height: image.height, pixels: image.pixels };
}

/** Whether pixel `i` (an RGBA offset) differs under the contract's metric. */
const differs = (a, b, i) => Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > CHANNEL_THRESHOLD;

// --- Reading the two files ---------------------------------------------------

const DATA_SVG = 'data:image/svg+xml;base64,';

/** Parse a transform list into a 2×3 matrix [a b c d e f]: matrix, translate, scale and rotate, what Typst and Graphviz write. */
export function parseTransform(text = '') {
  let m = [1, 0, 0, 1, 0, 0];
  const FUNCTIONS = /(matrix|translate|scale|rotate)\s*\(([^)]*)\)/g;
  for (const [, name, args] of text.matchAll(FUNCTIONS)) {
    const n = args.trim().split(/[\s,]+/).map(Number);
    if (name === 'matrix') m = multiply(m, n);
    else if (name === 'translate') m = multiply(m, [1, 0, 0, 1, n[0], n[1] ?? 0]);
    else if (name === 'scale') m = multiply(m, [n[0], 0, 0, n[1] ?? n[0], 0, 0]);
    else {
      // rotate(a [cx cy]) = translate(cx cy) rotate(a) translate(-cx -cy)
      const [a, cx = 0, cy = 0] = n;
      const r = (a * Math.PI) / 180;
      const cos = Math.cos(r);
      const sin = Math.sin(r);
      m = multiply(m, [1, 0, 0, 1, cx, cy]);
      m = multiply(m, [cos, sin, -sin, cos, 0, 0]);
      m = multiply(m, [1, 0, 0, 1, -cx, -cy]);
    }
  }
  if (text.replace(FUNCTIONS, '').trim() !== '') throw new Error(`transform ${JSON.stringify(text)} is outside what the contract reads`);
  return m;
}

const apply = (m, [x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/**
 * What the source file holds, in the flattener's scope order (the file, then
 * each embedded SVG, depth first): <use> references per scope, and each
 * top-level <image>'s geometry and box in the file's user space.
 */
export function sourceStructure(svg) {
  const scopes = [];
  const images = [];
  const visit = (root, depth) => {
    const scope = { uses: 0 };
    scopes.push(scope);
    const walk = (node, ctm) => {
      for (const child of node.children) {
        if (child.type !== 'element') continue;
        const m = child.name === 'svg' ? ctm : multiply(ctm, parseTransform(attr(child, 'transform') ?? ''));
        if (child.name === 'use') scope.uses += 1;
        if (child.name === 'image') {
          const href = attr(child, 'xlink:href') ?? attr(child, 'href') ?? '';
          const inner = parseXml(Buffer.from(href.slice(DATA_SVG.length), 'base64').toString('utf8')).root;
          const box = { x: Number(attr(child, 'x') ?? 0), y: Number(attr(child, 'y') ?? 0), width: Number(attr(child, 'width')), height: Number(attr(child, 'height')) };
          const corners = [[box.x, box.y], [box.x + box.width, box.y], [box.x, box.y + box.height], [box.x + box.width, box.y + box.height]].map((p) => apply(m, p));
          images.push({ depth, ...box, viewBox: attr(inner, 'viewBox'), corners });
          visit(inner, depth + 1);
        } else walk(child, m);
      }
    };
    walk(root, [1, 0, 0, 1, 0, 0]);
  };
  const { root } = parseXml(svg);
  visit(root, 0);
  return { viewBox: attr(root, 'viewBox'), scopes, images };
}

function multiply(p, q) {
  return [p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1], p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3], p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5]];
}

/**
 * What the flattened file holds, in the same scope order: glyph groups per
 * scope (the file, then each nested <svg>, depth first), and each nested
 * <svg>'s geometry.
 */
export function flatStructure(svg) {
  const scopes = [];
  const nested = [];
  const visit = (root) => {
    const scope = { glyphs: 0 };
    scopes.push(scope);
    const walk = (node) => {
      for (const child of node.children) {
        if (child.type !== 'element') continue;
        if (child.name === 'svg') {
          nested.push({ x: attr(child, 'x'), y: attr(child, 'y'), width: attr(child, 'width'), height: attr(child, 'height'), viewBox: attr(child, 'viewBox') });
          visit(child);
          continue;
        }
        if (child.name === 'g' && (attr(child, 'class') ?? '').split(/\s+/).includes(GLYPH_CLASS)) scope.glyphs += 1;
        walk(child);
      }
    };
    walk(root);
  };
  const { root } = parseXml(svg);
  visit(root);
  return { viewBox: attr(root, 'viewBox'), scopes, nested };
}

const numbers = (text) => (text ?? '').trim().split(/[\s,]+/).map(Number);

/** Structural findings: labels and geometry. */
export function structuralFindings(before, after) {
  const findings = [];
  const add = (control, detail) => findings.push({ control, detail });
  const source = sourceStructure(before);
  const flat = flatStructure(after);
  if (source.scopes.length !== flat.scopes.length) add('labels', `the source has ${source.scopes.length} document scope(s), the flattened file ${flat.scopes.length}`);
  source.scopes.forEach((scope, i) => {
    const glyphs = flat.scopes[i]?.glyphs;
    if (glyphs !== scope.uses) add('labels', `scope ${i} (${i === 0 ? 'the file' : `embedded SVG ${i}`}) had ${scope.uses} glyph reference(s), the flattened file holds ${glyphs ?? 0} glyph group(s)`);
  });
  if (source.images.length !== flat.nested.length) add('geometry', `the source has ${source.images.length} embedded image(s), the flattened file ${flat.nested.length} nested <svg>`);
  source.images.forEach((image, i) => {
    const svg = flat.nested[i];
    if (!svg) return;
    for (const key of ['x', 'y', 'width', 'height']) {
      if (Number(svg[key] ?? 0) !== image[key]) add('geometry', `nested <svg> ${i + 1} has ${key}=${svg[key]}, the image it replaces has ${image[key]}`);
    }
    const a = numbers(svg.viewBox);
    const b = numbers(image.viewBox);
    if (a.length !== 4 || a.some((v, k) => v !== b[k])) add('geometry', `nested <svg> ${i + 1} has viewBox="${svg.viewBox}", the embedded SVG has "${image.viewBox}"`);
  });
  return findings;
}

/**
 * The pixel boxes, in the render, that hold the replaced top-level images:
 * each image's corners mapped through its transforms and the root viewBox,
 * widened by one pixel on every side for anti-aliasing.
 */
export function imagePixelBoxes(structure, width, height) {
  const [vx, vy, vw] = numbers(structure.viewBox);
  const scale = width / vw;
  return structure.images
    .filter((image) => image.depth === 0)
    .map(({ corners }) => {
      const xs = corners.map(([x]) => (x - vx) * scale);
      const ys = corners.map(([, y]) => (y - vy) * scale);
      return {
        left: Math.max(0, Math.floor(Math.min(...xs)) - 1),
        top: Math.max(0, Math.floor(Math.min(...ys)) - 1),
        right: Math.min(width, Math.ceil(Math.max(...xs)) + 1),
        bottom: Math.min(height, Math.ceil(Math.max(...ys)) + 1),
      };
    });
}

/**
 * The whole contract for one figure. `kind` selects the pixel limit. Returns
 * the measurement and the findings, each naming its control; no finding means
 * the flattened file is visually equivalent under the contract.
 */
export function visualEquivalence({ kind, before, after, fontDir }) {
  if (!(kind in LIMITS)) throw new Error(`unknown figure kind ${JSON.stringify(kind)}; known: ${Object.keys(LIMITS).join(', ')}`);
  const findings = structuralFindings(before, after);
  const a = render(before, fontDir);
  const b = render(after, fontDir);
  const total = a.width * a.height;
  if (a.width !== b.width || a.height !== b.height) {
    findings.push({ control: 'pixels', detail: `the renders differ in size: ${a.width}×${a.height} before, ${b.width}×${b.height} after` });
    return { kind, changed: total, total, ratio: 1, limit: LIMITS[kind], outside: total, findings };
  }
  const boxes = imagePixelBoxes(sourceStructure(before), a.width, a.height);
  const inside = (x, y) => boxes.some((r) => x >= r.left && x < r.right && y >= r.top && y < r.bottom);
  let changed = 0;
  let outside = 0;
  for (let y = 0; y < a.height; y += 1) {
    for (let x = 0; x < a.width; x += 1) {
      if (!differs(a.pixels, b.pixels, (y * a.width + x) * 4)) continue;
      changed += 1;
      if (!inside(x, y)) outside += 1;
    }
  }
  const ratio = changed / total;
  const limit = LIMITS[kind];
  if (ratio > limit) findings.push({ control: 'pixels', detail: `${changed} of ${total} pixels changed (${(ratio * 100).toFixed(4)} %), the ${kind} limit is ${limit === 0 ? '0' : `${limit * 100} %`}` });
  if (outside > 0) findings.push({ control: 'clipping', detail: `${outside} changed pixel(s) lie outside the box of every replaced image` });
  return { kind, changed, total, ratio, limit, outside, findings };
}

// --- Mutation controls ----------------------------------------------------------

/** Delete the first glyph group: a lost label. */
export function deleteGlyphGroup(svg) {
  const open = svg.indexOf(`<g class="${GLYPH_CLASS}"`);
  if (open === -1) throw new Error('the file has no glyph group to delete');
  const close = svg.indexOf('</g>', open);
  return svg.slice(0, open) + svg.slice(close + '</g>'.length);
}

/** Change one attribute of the first nested <svg>. */
function editNested(svg, name, edit) {
  const start = svg.indexOf('<svg', 1);
  if (start === -1) throw new Error('the file has no nested <svg>');
  const end = svg.indexOf('>', start);
  const tag = svg.slice(start, end);
  const pattern = new RegExp(`\\s${name}="([^"]*)"`);
  const found = pattern.exec(tag);
  if (!found) throw new Error(`the nested <svg> has no ${name}`);
  const value = edit(Number(decodeXml(found[1])));
  return svg.slice(0, start) + tag.replace(pattern, ` ${name}="${value}"`) + svg.slice(end);
}

/** Move the first nested <svg> by 2 units: shifted geometry. */
export const offsetNested = (svg) => editNested(svg, 'x', (x) => x + 2);

/** Widen the first nested <svg> so it draws past its box: broken clipping. */
export const widenNested = (svg) => editNested(svg, 'width', (w) => w + 40);

export const MUTATIONS = [
  ['delete one label glyph group', deleteGlyphGroup, 'labels'],
  ['offset a nested <svg> by 2 units', offsetNested, 'geometry'],
  ['widen a nested <svg> past its box', widenNested, 'clipping'],
];
