// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import { unified } from '@astrojs/markdown-remark';
import sitemap from '@astrojs/sitemap';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { manifoldDocs } from '@maquinista-dev/manifold/astro';

import { MANIFOLD_ROUTES, SITE_BASE, SITE_ORIGIN } from './src/site.ts';

/**
 * The presentation theme, chosen at build time from the two optional themes
 * packaged inside `@maquinista-dev/manifold/themes/*`. Only the chosen theme's
 * entry module (`src/manifold.<variant>.ts`), components, fonts and stylesheet
 * enter the build. Content, routes and data are identical whichever is chosen.
 */
const VARIANTS = ['harbor', 'ledger'];
const variant = process.env.PROJECT_SITE_VARIANT ?? 'ledger';
if (!VARIANTS.includes(variant)) {
  throw new Error(`PROJECT_SITE_VARIANT="${variant}" is not one of: ${VARIANTS.join(', ')}`);
}

// https://astro.build/config
export default defineConfig({
  output: 'static',
  // Stylesheets stay files: each variant's CSS is then one artifact the runner
  // can compare, and nothing is inlined into a page by size.
  build: { inlineStylesheets: 'never' },
  integrations: [
    mdx(),
    sitemap(),
    manifoldDocs({
      site: SITE_ORIGIN,
      base: SITE_BASE,
      entry: `./src/manifold.${variant}.ts`,
      routes: MANIFOLD_ROUTES,
      sitemap: true,
      math: { unified, remarkMath, rehypeKatex },
      documentStylesheets: ['katex/dist/katex.min.css'],
    }),
  ],
});
