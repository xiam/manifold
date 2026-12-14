/**
 * The `.mdx` → plain-text transform, run over ten hand-built posts.
 *
 * These ten cases belong in the package's own suite: they test package code,
 * and `pnpm run check:manifold` runs them on every merge request.
 *
 * Why they exist at all is worth keeping. `plainMarkdown` needs targeted edge
 * cases beyond real example posts, because the
 * first run of a purpose-built suite found two defects immediately — both
 * silent, both building cleanly, both passing every surface check:
 *
 *   * an inline MDX comment swallowed the newline after it, so a following
 *     `## heading` stopped being a heading;
 *   * a component whose fallback read an expression-valued prop published a
 *     shorter sentence than the post contained.
 *
 * Case 1 and case 5 below are those two, kept as regressions.
 *
 * The registry is **Tidepool's**, not a hand-written stub. The transform's job
 * is to consult whatever registry a consumer hands it, so testing it against a
 * fabricated one would test this file rather than the package. Tidepool
 * registers a single component, `Callout`, whose text fallback reads `title`
 * and `note` — which is what makes cases 4 and 5 a genuine pair: an expression
 * prop the fallback never consults is allowed, and one it does consult is
 * refused.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainMarkdown } from '@maquinista-dev/manifold/render';
// Node strips the fixture's type annotations. Loading it in place exercises
// Tidepool's own explicit workspace dependency and the real registry.
import { COMPONENT_FALLBACKS as registry } from '../../../examples/tidepool/src/lib/component-fallbacks.ts';

/**
 * @type {{name: string, body: string, mdx?: boolean, expect?: string, reject?: string, throws?: string}[]}
 * `expect`/`reject` are substrings the flattened output must / must not contain;
 * `throws` is a substring of the error a refused post must produce.
 */
const TRANSFORM_FIXTURES = [
  {
    /*
     * The reviewer's reproduction. `Before {/* note *␟/}` followed by a heading
     * became one line, because the deletion helper written for a top-level
     * import swallowed the newline that ended its own line. Correct there,
     * destructive inline.
     */
    name: 'an inline comment does not swallow the line break after it',
    body: 'Before {/* editorial note */}\n## Important result\n\nBody.\n',
    expect: '\n## Important result',
    reject: 'Before ## Important result',
  },
  {
    name: 'a comment on its own line takes its blank lines with it',
    body: 'One.\n\n{/* a note */}\n\nTwo.\n',
    expect: 'One.\n\nTwo.\n',
  },
  {
    name: 'imports are removed and the prose starts the output',
    body: "import Callout from '../../components/Callout.astro';\n\nThe prose.\n",
    expect: 'The prose.',
    reject: 'import ',
  },
  {
    // An expression prop the fallback never reads is fine: Tidepool's Callout
    // fallback consults `title` and `note` only, and the note's meaning is the
    // literal text beside the expression.
    name: 'an unread expression prop is allowed',
    body:
      "import Callout from '../../components/Callout.astro';\n\n" +
      '<Callout title="Low water" note="Two hours after the peak." source={chart} />\n',
    expect: '[note: Low water] Two hours after the peak.',
  },
  {
    // ...and one the fallback *does* read is refused, because the alternative
    // is publishing a thinner sentence than the post contains and saying
    // nothing about it.
    name: 'an expression prop the fallback reads is refused',
    body:
      "import Callout from '../../components/Callout.astro';\n\n" +
      '<Callout title="Low water" note={observed} />\n',
    throws: 'reads `note`',
  },
  {
    name: 'an unregistered component is refused',
    body: "import Sparkline from '../../components/Sparkline.astro';\n\n<Sparkline />\n",
    throws: 'not registered',
  },
  {
    name: 'a real expression is refused',
    body: 'The answer is {answer}.\n',
    throws: '`{…}` expression',
  },
  {
    name: 'a spread is refused rather than half-read',
    body: "import Callout from '../../components/Callout.astro';\n\n<Callout {...props} />\n",
    throws: 'spreads its props',
  },
  {
    // A post explaining how to build on the package shows an import in a code
    // sample. Reading it as a real one would delete a line out of somebody's
    // example.
    name: 'an import inside a fence is left alone',
    body: "```mdx\nimport Callout from '../../components/Callout.astro';\n```\n",
    expect: "```mdx\nimport Callout from '../../components/Callout.astro';\n```",
  },
  {
    name: 'a .md body is returned untouched',
    body: 'Ordinary *Markdown* with a {brace} and a <Tag/> in prose.\n',
    mdx: false,
    expect: 'Ordinary *Markdown* with a {brace} and a <Tag/> in prose.\n',
  },
];

// Ten cases in, ten cases running — the count is the port's acceptance, so it
// is asserted rather than left to a reader of the test output.
test('all ten ported transform fixtures are present', () => {
  assert.equal(TRANSFORM_FIXTURES.length, 10);
});

for (const fixture of TRANSFORM_FIXTURES) {
  test(`transform: ${fixture.name}`, () => {
    const run = () =>
      plainMarkdown(fixture.body, { where: 'posts/fixture.mdx', mdx: fixture.mdx ?? true, registry });

    if (fixture.throws) {
      assert.throws(run, (error) => {
        assert.match(error.message, new RegExp(escapeRegExp(fixture.throws)));
        return true;
      }, `expected a refusal containing ${JSON.stringify(fixture.throws)}`);
      return;
    }

    const out = run();
    if (fixture.expect) {
      assert.ok(out.includes(fixture.expect), `output is missing ${JSON.stringify(fixture.expect)}:\n${out}`);
    }
    if (fixture.reject) {
      assert.ok(!out.includes(fixture.reject), `output still contains ${JSON.stringify(fixture.reject)}:\n${out}`);
    }
  });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
