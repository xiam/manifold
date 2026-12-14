import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// The API reference's examples are type-checked in test/types/*.example.ts
// (`pnpm run check`), and the reference embeds them verbatim. This test holds the
// two together: every marked region of an example file appears as a ```ts block
// in its reference page, and every ```ts block on that page is one of the
// regions — so a reference example cannot drift into code nobody compiles.
const PAIRS = [
  ['types/documents.example.ts', '../../../docs/reference/documents.md'],
  ['types/document-surfaces.example.ts', '../../../docs/reference/document-surfaces.md'],
  ['types/navigation.example.ts', '../../../docs/reference/navigation.md'],
  ['types/posts.example.ts', '../../../docs/reference/posts.md'],
  ['types/render.example.ts', '../../../docs/reference/render.md'],
  ['types/tools.example.ts', '../../../docs/reference/tools.md'],
  ['types/themes.example.ts', '../../../docs/reference/themes.md'],
  ['types/astro.example.ts', '../../../docs/reference/astro.md'],
];

const REGION = /^\/\/ --- example: (\S+) ---\n([\s\S]*?)^\/\/ --- end ---$/gm;
const TS_BLOCK = /^```ts\n([\s\S]*?)^```$/gm;

for (const [example, reference] of PAIRS) {
  test(`${reference.split('/').pop()} embeds ${example} verbatim`, async () => {
    const code = await readFile(fileURLToPath(new URL(example, import.meta.url)), 'utf8');
    const prose = await readFile(fileURLToPath(new URL(reference, import.meta.url)), 'utf8');
    const regions = [...code.matchAll(REGION)].map((m) => ({ name: m[1], body: m[2] }));
    const blocks = [...prose.matchAll(TS_BLOCK)].map((m) => m[1]);
    assert.ok(regions.length > 0, `${example} marks no example regions`);
    for (const { name, body } of regions) {
      assert.ok(blocks.includes(body), `region "${name}" of ${example} is not embedded verbatim in ${reference}`);
    }
    for (const block of blocks) {
      assert.ok(
        regions.some((r) => r.body === block),
        `a \`\`\`ts block in ${reference} is not a region of ${example}:\n${block.slice(0, 200)}`,
      );
    }
  });
}
