/**
 * The flattener's visual-equivalence contract, over the
 * four committed raw Typst outputs (scripts/test/fixtures/typst/, one per
 * figure kind): scripts/lib/visual-equivalence.mjs with the pinned rasterizer
 * (@resvg/resvg-js 2.6.2, a root devDependency) and the site's vendored fonts.
 *
 *   - each kind flattens within its pixel limit (0 changed pixels for
 *     fletcher, cetz-plot and cetz; at most 2.5 % for diagraph), with the
 *     label, geometry and clipping controls passing; the measurement is
 *     printed as a test diagnostic;
 *   - the three mutation controls fail, each with a finding that names the
 *     control it trips: a deleted label glyph group (labels), a nested <svg>
 *     moved by 2 units (geometry), a nested <svg> widened past its box
 *     (clipping);
 *   - the metric is the stated one: a channel sum of exactly 24 is unchanged,
 *     25 is changed.
 *
 * scripts/check-project-site.mjs holds freshly compiled figures to the same
 * contract.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { flattenSvg } from '@maquinista-dev/manifold/tools';
import {
  CHANNEL_THRESHOLD,
  LIMITS,
  MUTATIONS,
  RASTERIZER,
  parseTransform,
  renderOptions,
  visualEquivalence,
} from '../lib/visual-equivalence.mjs';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const REPO = resolve(HERE, '..', '..');
const FONTS = join(REPO, 'examples', 'project-site', 'figures', 'fonts');
const KINDS = ['fletcher', 'diagraph', 'cetz-plot', 'cetz'];
const raw = (kind) => readFileSync(join(HERE, 'fixtures', 'typst', `${kind}.svg`), 'utf8');
const controlsOf = (findings) => [...new Set(findings.map((f) => f.control))].sort();

describe('visual equivalence: the pinned definition', () => {
  test('the rasterizer is the exact root devDependency the contract names', () => {
    const root = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
    assert.equal(root.devDependencies[RASTERIZER.package], RASTERIZER.version);
    const installed = JSON.parse(readFileSync(join(REPO, 'node_modules', ...RASTERIZER.package.split('/'), 'package.json'), 'utf8'));
    assert.equal(installed.version, RASTERIZER.version);
  });
  test('options: white background, width 1000, the vendored fonts only', () => {
    assert.deepEqual(renderOptions(FONTS), {
      background: 'white',
      fitTo: { mode: 'width', value: 1000 },
      font: { loadSystemFonts: false, fontDirs: [FONTS], defaultFontFamily: 'DejaVu Sans' },
    });
    assert.equal(CHANNEL_THRESHOLD, 24);
    assert.deepEqual(LIMITS, { fletcher: 0, 'cetz-plot': 0, cetz: 0, diagraph: 0.025 });
  });
  test('the metric: a channel sum of 24 is unchanged, 25 is changed', () => {
    const square = (fill) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" width="10" height="10"><rect width="10" height="10" fill="${fill}"/></svg>`;
    const base = square('#808080');
    const at = (fill) => visualEquivalence({ kind: 'diagraph', before: base, after: square(fill), fontDir: FONTS });
    assert.equal(at('#888880').changed, 0, 'ΔR 8 + ΔG 8 + ΔB 0 = 16');
    assert.equal(at('#8c8c80').changed, 0, 'ΔR 12 + ΔG 12 = 24 is not changed');
    assert.equal(at('#8c8d80').changed, 1000 * 1000, 'ΔR 12 + ΔG 13 = 25 is changed');
  });
  test('reads the transforms Typst writes and refuses others', () => {
    assert.deepEqual(parseTransform('matrix(1 0 0 1 6 6) translate(2) scale(2 3)'), [2, 0, 0, 3, 8, 6]);
    assert.deepEqual(parseTransform('scale(1 1) rotate(0) translate(4 191.4)'), [1, 0, 0, 1, 4, 191.4]);
    assert.throws(() => parseTransform('skewX(10)'), /outside what the contract reads/);
  });
});

describe('visual equivalence: the four figure kinds', () => {
  for (const kind of KINDS) {
    test(`${kind}: within its limit, with the label, geometry and clipping controls passing`, (t) => {
      const before = raw(kind);
      const after = flattenSvg(before).svg;
      const result = visualEquivalence({ kind, before, after, fontDir: FONTS });
      t.diagnostic(`${kind}: ${result.changed} of ${result.total} pixels changed (${(result.ratio * 100).toFixed(4)} %), ${result.outside} outside the image boxes, limit ${result.limit * 100} %`);
      assert.deepEqual(result.findings, []);
      if (LIMITS[kind] === 0) assert.equal(result.changed, 0);
      else assert.ok(result.changed > 0, 'diagraph is not pixel-identical: its Graphviz layer is no longer an intermediate bitmap');
    });
  }
});

describe('visual equivalence: mutation controls, each naming the control it trips', () => {
  const before = raw('diagraph');
  const after = flattenSvg(before).svg;
  for (const [name, mutate, control] of MUTATIONS) {
    test(`${name} → ${control}`, () => {
      const result = visualEquivalence({ kind: 'diagraph', before, after: mutate(after), fontDir: FONTS });
      assert.ok(controlsOf(result.findings).includes(control), JSON.stringify(result.findings, null, 2));
      assert.ok(result.findings.filter((f) => f.control === control).every((f) => typeof f.detail === 'string' && f.detail !== ''));
    });
  }
  test('a deleted glyph group fails on a zero-tolerance kind too', () => {
    const cetz = raw('cetz');
    const result = visualEquivalence({ kind: 'cetz', before: cetz, after: MUTATIONS[0][1](flattenSvg(cetz).svg), fontDir: FONTS });
    assert.ok(controlsOf(result.findings).includes('labels'), JSON.stringify(result.findings, null, 2));
  });
});
