// @ts-check
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';

// The build origin and prefix come from this project's own typed inputs, exactly
// as they do for the first consumer: the same SITE object that names the origin
// and the prefix also sets what the build stamps, so `site` and `SITE.site`, and
// `base` and `SITE.base`, can never disagree. `TIDEPOOL_BASE` selects the prefix
// (src/consts.ts); unset, it is `/`.
import { SITE } from './src/consts.ts';

/**
 * Keep Vite's hash-update marker out of the inlined stylesheet.
 *
 * This is the same guard the first consumer carries, and for the same reason:
 * `inlineStylesheets: 'always'` copies each finalized stylesheet into the page
 * before Vite deletes its `/*$vite$:N*\/` bookkeeping marker, so the marker
 * lands in every page's `<style>` block. A user Vite plugin cannot reach the CSS
 * asset in any hook, so it is stripped here where it lands, narrowly — only
 * immediately before an inlined sheet's closing `</style>` — and a marker that
 * survives fails the build rather than shipping. It is engine-shaped bookkeeping
 * the composition root names for itself; if a later Vite stops leaking it, this
 * matches nothing and can go.
 */
const stripViteHashUpdateMarker = () => ({
  name: 'tidepool:strip-vite-hash-update-marker',
  hooks: {
    /** @param {{ dir: URL }} context */
    'astro:build:done': async ({ dir }) => {
      const trailingMarker = /\n?\/\*\$vite\$:\d+\*\/(?=<\/style>)/g;
      const anyMarker = /\/\*\$vite\$:\d+\*\//;
      const styleBlocks = /<style[^>]*>([\s\S]*?)<\/style>/g;
      const root = fileURLToPath(dir);
      const entries = await readdir(root, { recursive: true, withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
        const file = join(entry.parentPath, entry.name);
        const html = await readFile(file, 'utf8');
        const stripped = html.replace(trailingMarker, '');
        for (const [, css] of stripped.matchAll(styleBlocks)) {
          if (anyMarker.test(css)) {
            throw new Error(
              `${file}: a Vite hash-update marker survived inside a <style> block. ` +
                'The strip in astro.config.mjs no longer matches what Vite emits.',
            );
          }
        }
        if (stripped !== html) await writeFile(file, stripped);
      }
    },
  },
});

/**
 * The prefix as Astro takes it: exactly as manifold spells it. Astro 7.4.1
 * serves a prefix correctly only when it holds no percent-escape, so one that
 * does is refused here, naming the reason, rather than failing mid-build or
 * shipping URLs that leave the site:
 *
 * - a literal `%` (`/a%25b`): Astro decodes the request path to `/a%b/x` and
 *   cannot strip the encoded base, while Vite refuses the decoded base `/a%b`;
 * - a non-ASCII segment (`/caf%C3%A9`): Astro's routes need the decoded base
 *   (`/café`), but its image pipeline then joins the encoded base a second
 *   time and writes the images under `dist/café/`;
 * - any other escape (`/a%24b`, the canonical `/a$b`): the build succeeds, but
 *   the image pipeline escapes the `%` again, so image URLs name `/a%2524b/`,
 *   outside the prefix.
 *
 * @param {string} base the canonical prefix, from normalizeBase
 * @param {string} variable the environment variable that chose it
 * @returns {string}
 */
function astroBase(base, variable) {
  if (base.includes('%')) {
    throw new Error(
      `${variable}="${process.env[variable]}": Astro 7.4.1 cannot serve the site prefix "${base}" correctly, because it ` +
        'holds a percent-escape (its image URLs are escaped twice or its routes do not match); choose a prefix of ' +
        'unreserved ASCII characters.',
    );
  }
  return base;
}

// https://astro.build/config
export default defineConfig({
  site: SITE.site,
  base: astroBase(SITE.base, 'TIDEPOOL_BASE'),
  output: 'static',
  // Every page is a self-contained document: the whole stylesheet is inlined,
  // and CSS packaging is a function of the CSS alone rather than of the module
  // graph. This pair is engine-neutral infrastructure a consumer keeps so that
  // importing the engine cannot flip a scoped rule between inline and external.
  build: {
    inlineStylesheets: 'always',
  },
  vite: {
    build: {
      cssCodeSplit: false,
    },
  },
  // Astro 7 defaults to a whitespace-sensitive HTML compressor that deletes a
  // space between text and a following tag; the first consumer found that broke
  // a licence sentence, and the licence propagation checks read that text. Keep
  // the Astro-6 behaviour so a licence line reads the same before and after.
  compressHTML: true,
  integrations: [mdx(), sitemap(), stripViteHashUpdateMarker()],
  markdown: {
    // Tidepool has no mathematics and no diagrams, so it needs none of the
    // first consumer's explicit unified() pipeline — a smaller Markdown surface
    // is the point of a second, different publication. It therefore stays on
    // Astro 7's default processor (satteri) on purpose: examples/project-site
    // names the unified route explicitly, so the two fixtures cover both routes
    // Do not add mathematics here without that route — on
    // the default one it either fails the build or ships as literal `$…$` text.
    // Prism rather than Astro's default Shiki: Shiki writes an inline colour on
    // every token, which no stylesheet can restyle, while Prism emits `token`
    // classes (`comment`, `keyword`, `string`, …) that src/styles/global.css
    // colours for the dark signal theme. It ships inside Astro's Markdown
    // packages, so it adds no dependency.
    syntaxHighlight: 'prism',
  },
});
