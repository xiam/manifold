import assert from 'node:assert/strict';

// Shared by the prefixed twins of the surface and metadata tests (#28). Not a
// test file itself: `node --test test/*.test.mjs` does not run it.

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Assert that every absolute URL on `origin` anywhere in `body` carries the
 * site prefix, and that none has a doubled slash.
 *
 * Two readings, deliberately. The grep reads the whole body as text: every
 * occurrence of the origin must be followed by `<prefix>/`, so a call site that
 * still builds a URL from the bare origin fails here even if no parser would
 * call what it emitted a URL. The parse reads each URL-shaped run and checks
 * its pathname, so `//` anywhere after the origin fails too.
 *
 * Returns the URLs on `origin`, so a caller can also assert what was found.
 */
export function assertEveryUrlPrefixed(body, origin, prefix, label = 'surface') {
  const unprefixed = body.match(new RegExp(`${escape(origin)}(?!${escape(prefix)}/)`, 'g')) ?? [];
  assert.deepEqual(unprefixed, [], `${label}: a URL on ${origin} is missing the prefix ${prefix}`);

  // A URL that ends a sentence is followed by its full stop, which is prose.
  const own = (body.match(/https?:\/\/[^\s<>"'()[\]&\\]+/g) ?? [])
    .map((url) => url.replace(/[.,;:]+$/, ''))
    .filter((url) => url.startsWith(`${origin}/`));
  assert.ok(own.length > 0, `${label}: no URL on ${origin} was emitted at all`);
  for (const url of own) {
    const rest = url.slice(origin.length);
    assert.doesNotMatch(rest, /\/\//, `${label}: ${url} has a doubled slash`);
    assert.ok(rest === `${prefix}/` || rest.startsWith(`${prefix}/`), `${label}: ${url} is not under ${prefix}/`);
  }
  return own;
}
