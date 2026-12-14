# Upgrading and troubleshooting

## Before you upgrade: read the class, not the number

Every manifold version is in exactly one class, and the
[changelog](../../CHANGELOG.md) names it in each entry:

| Class | What it means for your site | Version before `1.0.0` |
|---|---|---|
| **Incompatible** | You must change something: adapt to a contract change, satisfy a check your build newly fails, or move a peer pin or Node floor in the same commit. | `y` (`0.2.x → 0.3.0`) |
| **Additive** | Something new is available. Your build is unaffected until you use it. | `z` |
| **Corrective** | A fix that changes no conforming site's build. | `z` |

**Before `1.0.0` the version number cannot tell additive from corrective.** Both
are a `z` bump. Only the changelog separates them. The case that surprises people
is a **peer bump**: a change to the exact `astro`, `@mdx-js/mdx` or `remark-math`
pin, or to an `engines` floor, is incompatible whatever the API did, because
your manifest and lockfile were built against the old constraint. The full rule
is in [SPECS.md](../SPECS.md#versioning-and-compatibility).

Read the changelog, not just the release announcement. The changelog in the
repository records every version and its compatibility class before a release
is tagged.

This manual is versioned with the package. Its
[compatibility level](README.md#compatibility-level) names the version it was
proven against, and a release that changes what the manual teaches updates the
manual in the same merge request.

## Upgrade with `manifold upgrade`

For a site installed from verified release archives, place the new candidate
release assets (`maquinista-dev-manifold-<version>.tgz`, `SHA256SUMS`, and
`SHA512SUMS`, plus optional `archive.json` digest evidence when available) in
`../releases/`, preview the upgrade with `--dry-run`, apply it, and run the
full frozen build and verification sequence:

<!-- manual:run id="upgrade" -->
```sh
pnpm exec manifold upgrade ../releases/maquinista-dev-manifold-0.5.0.tgz --dry-run
pnpm exec manifold upgrade ../releases/maquinista-dev-manifold-0.5.0.tgz
pnpm install --frozen-lockfile
pnpm run check
pnpm run build
pnpm run verify
```

Replace `0.5.0` with the candidate version you are upgrading to.
`manifold upgrade` refuses any archive without verified digest evidence
(explicit `--sha256` / `--integrity` flags or adjacent `SHA256SUMS`,
`SHA512SUMS`, or `archive.json` sidecars), reads `package.json` and
`consumer-pins.json` directly from the verified in-memory bytes, updates
`@maquinista-dev/manifold`, exact peers, `packageManager`, and `engines.node`
atomically, resolves lock-only under pinned `pnpm@12.28.0`, validates the
standalone lock graph and exact archive realpath + SHA-512 integrity binding,
and rolls back `package.json` and `pnpm-lock.yaml` if anything fails.

`pnpm run check:guide` runs this sequence against a verified candidate archive
bundle in the installed tutorial and verifies that `--dry-run` changes nothing
and that the applied upgrade produces a valid, artifact-bound standalone lock.

## Upgrade steps

For a manual pin move — including the **first migration from a retired-registry
`0.4.0` site to a verified `0.5.0` archive** (where `0.4.0` has no `manifold`
CLI binary yet) — upgrade on a branch. Move the pins first, then ask pnpm
whether the new graph resolves **before** anything is installed.

1. Place and checksum-verify the release archive bundle
   (`maquinista-dev-manifold-0.5.0.tgz`, `SHA256SUMS`, `SHA512SUMS`) in
   `../releases/` beside your project directory.
2. Edit `package.json`. Point `@maquinista-dev/manifold` at the verified
   relative archive locator (`"file:../releases/maquinista-dev-manifold-0.5.0.tgz"`),
   set `"packageManager": "pnpm@12.28.0"` (and `engines.node` matching the
   release's pin contract), remove any legacy `.npmrc` registry routing file if
   present, and move every peer pin that the changelog entry names. If you pin
   a package that manifold's peers require, read the new version's
   [pin contract](#what-a-version-requires-of-your-pins) first.
3. Ensure strict pnpm resolution is enabled in `pnpm-workspace.yaml` before
   resolving (sites migrating from `0.4.0` without a `pnpm-workspace.yaml` must
   create it first, otherwise pnpm warns on peer mismatches instead of failing
   closed):

<!-- manual:excerpt from="examples/project-site/pnpm-workspace.yaml" -->
```yaml
strictPeerDependencies: true
autoInstallPeers: false
resolvePeersFromWorkspaceRoot: false
engineStrict: true
enablePrePostScripts: true
nodeLinker: isolated
hoist: false
strictDepBuilds: true
allowBuilds: {}
```

4. Resolve, then install, check, build and verify:

<!-- manual:run id="candidate" -->
```sh
pnpm install --lockfile-only --no-frozen-lockfile
pnpm install --frozen-lockfile
pnpm run check
pnpm run build
pnpm run verify
```

5. Commit `package.json`, `pnpm-workspace.yaml`, and `pnpm-lock.yaml` together.
   Once `0.5.0` is installed, `pnpm exec manifold upgrade` is available for
   subsequent releases.

The first command checks the proposed manifest with strict peer resolution
and updates `pnpm-lock.yaml`. It leaves the existing `node_modules` untouched.
If it fails with `ERR_PNPM_PEER_DEP_ISSUES`, use the installed and wanted
versions in the diagnostic to align your pins with the exact peers and
`obligations` in the candidate's pin contract.

**Then `pnpm install --frozen-lockfile` installs exactly the lockfile you just validated**, and the
rest is the sequence from [getting started](getting-started.md#6-every-build-from-now-on).
`pnpm run check` and `pnpm run verify` catch different things. A removed export
or a narrowed type breaks your *compilation*, and only `pnpm run check` sees it.
A changed rule that your build no longer satisfies shows up as a finding from
`pnpm run verify`, naming the file. If both pass, the upgrade stayed within the
contract. A site that passes `verify` before an upgrade and fails after it has
found an incompatible change, whatever the version number claimed.

A frozen install refuses a changed manifest with
`ERR_PNPM_OUTDATED_LOCKFILE` until the lock-only command updates the lock.

`pnpm run check:guide` in the manifold repository runs this sequence twice. It
runs it from a copy of the tutorial with no `node_modules` and no lockfile, and
the sequence must pass. It runs it again from a copy with a full, older
install, pointed at a candidate whose peer your pins reject, and the first line
must stop with `ERR_PNPM_PEER_DEP_ISSUES` naming that peer.

## From 0.2.2 to 0.2.3

`0.2.3` adds the [site prefix](content.md#the-site-prefix).
Its class is **additive**; its [changelog](../../CHANGELOG.md) entry is the
release note.

**Nothing changes for a site hosted at a domain root.** Move the manifold pin
and nothing else. No peer pin or `engines` floor moves. At the root prefix every
surface and metadata output is byte-for-byte what `0.2.2` emits. No `verify`
check changes its verdict on a build that passed: every reference that passed
still passes, and every refused one is still refused.

Two refusals keep their verdict and change their wording:

| Input | `0.2.2` said | Now says |
|---|---|---|
| a catalog `site` with a path | `… is not a bare origin.`, then that a path was not supported | ``… is not a bare origin. A site served under a path prefix states the prefix in `base` (here "…") and keeps `site` the bare origin.`` |
| a relative structured `href`, such as `../x/` | `… is neither site-root-relative nor an absolute https: URL` | ``… is relative and needs a source page (`from`) to resolve against`` |

What is new, if you want it:

- `base`, an optional setting beside `site` on the catalog input,
  `PublishingSite` and `SiteIdentity`, and `normalizeBase` and `joinBase` on
  `/content` ([the site prefix](content.md#the-site-prefix));
- `from` on a structured reference, so that verification resolves a
  document-relative link against the page it is on
  ([links under a prefix](content.md#links-under-a-prefix));
- serving a build under a path prefix
  ([hosting under a prefix](publishing.md#hosting-under-a-prefix)).

To move a root site under a prefix, set `base` in one constant, give it to
Astro, the catalog and `SITE`, route every template href through `joinBase`,
rewrite root-anchored prose links as document-relative ones, then build and
verify with that prefix.

## From 0.2.3 to 0.3.0

`0.3.0` moves the feed sanitiser, `sanitize-html`, from `2.17.7` to `2.18.1`.
That clears three advisories from your dependency tree. Its class is
**incompatible**; its [changelog](../../CHANGELOG.md#030) entry is the release
note. It adds no API, and no export, type, peer pin or `engines` floor moves.

**Before you move the pin, check your posts for `<iframe>` fallbacks.**
`2.18.1` restores the markup between `<iframe>` and `</iframe>` as sanitised
markup. `0.2.3` put that fallback in the feed as escaped text. If a fallback
holds an `<img>` from another origin, the build on `0.3.0` stops at `rss.xml`:
the same-origin feed check refuses the image and names the post and the image
origin. This post builds on `0.2.3` and fails on `0.3.0`:

<!-- manual:skip reason="example post markup that 0.3.0 refuses at rss.xml" -->
```html
<iframe src="https://video.example/embed/42">
  <img src="https://video.example/poster.jpg" alt="Poster">
</iframe>
```

Search your content for iframes, and read the fallback of each one:

<!-- manual:skip reason="a search over your own content directory" -->
```sh
grep -rn '<iframe' src/content
```

To fix such a post, remove the off-origin image from the fallback, or publish
the image from your own site and refer to it by a same-origin path. Both fixes
also build on `0.2.3`, so you can commit them before the pin move or in the
same commit.

**The feed can change without a failed build.** A fallback that passes the
check now reaches the feed as markup, for example `<strong>` and an absolute
`<a href>`, where `0.2.3` shipped escaped text. If your feed's exact content
matters, compare `dist/rss.xml` before and after the pin move. Do not put a
registered component inside an `<iframe>`: in the feed it can become an empty
element, and no check reports it.

**Then move the manifold pin and nothing else**, with the
[upgrade steps](#upgrade-steps). No other pin moves.

## From 0.3.0 to 0.4.0

`0.4.0` moves the exact `astro` peer from `7.3.2` to `7.4.1`, and the Node
floor from `>=22.12.0` to `>=22.22.0`. Astro 7.4.1 declares that floor itself,
and manifold's floor is Astro's. Its class is **incompatible**; its
[changelog](../../CHANGELOG.md#040) entry is the release note. It adds no API,
and no export, type or `verify` verdict changes.

**First, check the Node version everywhere you install.** Run this on your
machine and in your CI job:

<!-- manual:skip reason="prints the Node version of your own machine or CI job" -->
```sh
node --version
```

It must print `v22.22.0` or newer. Check the CI image too: a job that runs on
`node:22.12` or `node:22.21` stops at `pnpm install --frozen-lockfile` with `ERR_PNPM_UNSUPPORTED_ENGINE` under
`engineStrict: true`. If your `package.json` declares `engines.node`, or your
repository has an `.nvmrc`, raise it to `>=22.22.0` (or `22.22.0`) in the same
commit.

**Then move two pins together, in one commit.** Set
`@maquinista-dev/manifold` to `0.4.0` and `astro` to exactly `7.4.1`:

<!-- manual:skip reason="an excerpt of your own package.json after the pin move" -->
```json
    "@maquinista-dev/manifold": "0.4.0",
    "astro": "7.4.1",
```

Neither pin works alone. manifold `0.4.0` with `astro@7.3.2`, or manifold
`0.3.0` with `astro@7.4.1`, stops the first line of the
[upgrade steps](#upgrade-steps) with `ERR_PNPM_PEER_DEP_ISSUES` naming `astro`. No other pin
moves: `@mdx-js/mdx@3.1.1` and `remark-math@6.0.0` stay, and
`@astrojs/markdown-remark` is still constrained to `^7.3.0`, so the `7.3.1` pin
in the [pin contract](#what-a-version-requires-of-your-pins) stays valid.

**Then refresh the lockfile** with the [upgrade steps](#upgrade-steps): the
lock-only install, then `pnpm install --frozen-lockfile`,
check, build and verify. Commit `package.json`, `pnpm-lock.yaml` and any
Node floor change together.

What else changes:

- The refusal of a percent-escaped site prefix now names Astro 7.4.1 instead
  of 7.3.2. The verdict is the same.
- Astro 7.4 fails `astro build` when a remark or rehype plugin throws during
  content sync. Astro 7.3 exited 0. A build that passed on `0.3.0` and stops
  here has found a plugin error that `0.3.0` hid.
- The move clears
  [GHSA-mpr7-6m5w-76rw](https://github.com/advisories/GHSA-mpr7-6m5w-76rw)
  (low, SSR only) from your dependency tree.

## What a version requires of your pins

Every manifold version ships its pin contract, `consumer-pins.json`, inside the
package. From a verified release archive, read it directly without installing
or resolving anything — it works in an empty directory, in a project with no
lockfile, and in a project whose current manifest does not resolve:

<!-- manual:run id="retrieve" -->
```sh
tar -xOzf releases/maquinista-dev-manifold-0.5.0.tgz package/consumer-pins.json
```

Replace `0.5.0` with the version you are considering.
`consumer-pins.json` ships from `0.2.1` on; `0.2.0` and earlier do not contain
it, and `tar` reports that the file is not found in the archive. Check the
[compatibility level](README.md#compatibility-level) for what is published.
`pnpm run check:guide` runs this command against the freshly packed
candidate, from an empty directory.

The file has five fields:

| Field | What it is |
|---|---|
| `manifold` | The version the contract is for. |
| `resolver` | The exact package manager and version used by the release's consumer gate. |
| `peers` | manifold's exact peers. Pin these exactly. |
| `obligations` | Constraints that manifold's peers place on other packages: `package`, `constraint`, and `declaredBy`. If you pin that package, your pin must satisfy the constraint. `optional: true` means the peer can be absent. The constraint applies when the package is present. |
| `proven` | Exact pins that manifold's gate resolves to a valid graph, together with `peers`, before the version is published. Copy them when you want a complete no-caret recipe. |

`obligations` are ranges, not pins. A range such as `^7.3.0` tells you which
pins are acceptable. `proven` names one exact set that is known to work. For
this version, `proven` is the strict fixture that manifold's gate resolves on
every merge request:

<!-- manual:excerpt from="examples/strict-consumer/package.json" -->
```json
  "dependencies": {
    "@maquinista-dev/manifold": "0.5.0",
    "astro": "7.4.1",
    "@mdx-js/mdx": "3.1.1",
    "remark-math": "6.0.0",
    "@astrojs/markdown-remark": "7.3.1",
    "@astrojs/mdx": "8.0.1",
    "@astrojs/sitemap": "3.7.3"
  }
```

For a project with no manifold yet, copy `peers` and `proven` into your
manifest, then run the lock-only command in the [upgrade steps](#upgrade-steps).

## Troubleshooting

Each entry gives the symptom, the cause, and the fix.

### Archive and installation issues

| Symptom | Cause | Fix |
|---|---|---|
| `E404` for `@maquinista-dev/manifold` on the public npm registry | `@maquinista-dev/manifold` is distributed as verified GitHub Release archives, not on npmjs. | Download the verified archive from `https://github.com/xiam/manifold/releases` and install via `manifold init` or `manifold upgrade` ([getting started](getting-started.md#1-place-and-verify-the-release-archive)). |
| `manifold upgrade` refuses an archive with a missing or mismatched checksum | No adjacent `SHA256SUMS` / `SHA512SUMS` / `archive.json` sidecar or explicit `--sha256` / `--integrity` flag, or the tarball bytes changed. | Re-download the release archive and checksum files together, verify with `sha256sum --check SHA256SUMS` and `sha512sum --check SHA512SUMS`, and re-run `manifold upgrade`. |
| `pnpm install --frozen-lockfile` fails because the relative `file:` archive path is missing | The archive was moved or omitted beside the project directory. | Restore the exact verified `.tgz` at the relative path recorded in `package.json` and `pnpm-lock.yaml`, or upgrade cleanly via `manifold upgrade`. |

### Unsupported runtime

| Symptom | Cause | Fix |
|---|---|---|
| `ERR_PNPM_UNSUPPORTED_ENGINE` and the install stops | Node is below a floor. The error names the package: `@maquinista-dev/manifold` or `astro` for `>=22.22.0`, your site for its own floor. | Install a supported Node: `>=22.22.0` ([the Node floor](getting-started.md#the-node-floor)). |
| `pnpm run verify` fails with `ERR_UNKNOWN_FILE_EXTENSION ".ts"` | Node is older than 22.18 and cannot import the site's `.ts` modules without a flag. Under the supported floor this cannot happen, so the install ran without `engineStrict: true`. | Use Node `>=22.22.0` and restore `engineStrict: true`. |

### Dependency resolution

| Symptom | Cause | Fix |
|---|---|---|
| `pnpm install --frozen-lockfile` exits `ERR_PNPM_OUTDATED_LOCKFILE` | The manifest and lockfile disagree. | First install: `pnpm install`, then commit the lockfile. Upgrade: `pnpm install --lockfile-only --no-frozen-lockfile` first ([upgrade steps](#upgrade-steps)). |
| `ERR_PNPM_PEER_DEP_ISSUES` naming `astro`, `@mdx-js/mdx` or `remark-math` | Your pin differs from manifold's exact peer. | Pin exactly what manifold's `peerDependencies` names. The changelog entry of an incompatible release lists the new pins. |
| `ERR_PNPM_PEER_DEP_ISSUES` naming a package that manifold does not peer on, such as `@astrojs/markdown-remark` | You pin a package outside a constraint that one of manifold's peers declares. | Read `obligations` in the version's [pin contract](#what-a-version-requires-of-your-pins), and move your pin into the constraint or to the `proven` value. |
| A schema or MDX error that names no obvious cause; `pnpm why astro` shows multiple resolutions | Two copies of a shared peer. | One `astro`, one `@mdx-js/mdx`: fix the pins until each appears once. |

### Missing exports

| Symptom | Cause | Fix |
|---|---|---|
| `pnpm run check` fails with `Specified tsconfig file …tsconfig.json does not exist` or `ts(2307): Cannot find module '@maquinista-dev/manifold/content'`, while `pnpm run build` succeeds | `tsconfig.json` is missing, so TypeScript cannot read the package's exports map or check `.ts` files. | Add the `tsconfig.json` from [getting started](getting-started.md#2-create-the-project-and-its-pnpm-configuration). |
| `ts(2305): Module '"@maquinista-dev/manifold/content"' has no exported member 'buildDocumentCatalog'` (or another name from the compatibility table) | The installed version predates that API. | Check the [compatibility level](README.md#compatibility-level). The document APIs need `0.2.1` or later. |
| `ERR_PACKAGE_PATH_NOT_EXPORTED` at build or verify time | You imported a path the package does not export, such as `@maquinista-dev/manifold/dist/...`. | Import only the public subpaths: `/content`, `/metadata`, `/render`, `/surfaces`, `/verify`, `/themes`, `/themes/ledger`, `/themes/harbor`, `/astro`, or `/tools`. |

### Broken references

| Symptom | Cause | Fix |
|---|---|---|
| The build stops: `navigation › … references unknown document "manual/…"` | A navigation node names a document that is not in the catalog: renamed, moved or deleted. | Update `src/navigation.ts`, or restore the file. |
| The build stops: `references draft document "…" — navigation never links to a draft` | A placed document was marked `draft: true`. | Remove it from the tree until it publishes. |
| The build stops: `document catalog refused (N):` followed by a list | Two things map to one file, or a path breaks a rule. Each line names the owners. | Rename one of the two. Collisions ignore case, Unicode normalization and a trailing slash ([content](content.md#the-catalog-urls-are-yours-validated-by-manifold)). |
| `pnpm run verify`: `… "manual/…" rendered no element with id "…"` | A `related:` or other structured reference points at a heading that does not exist. | Use the heading's rendered id, or fix the heading. |
| `pnpm run verify`: `… is not in canonical URL form — the URL parser reads it as "…"` | An `href` in data is not written as a browser serializes it. | Write it exactly as the message shows. |
| `pnpm run verify`: `page "/…/" was not emitted` | The route and `resolvePath` disagree, or the build skipped a page. | Make the route mirror `resolvePath`. |
| A link in a page body is broken, and every check passed | Prose links are not checked by anything. | Move links that matter into data ([content](content.md#structured-references-versus-prose-links)). |
| `pnpm run verify`: `… names a path outside the site prefix "/…" — a browser would leave the site` | Under a prefix, an `href` omits the prefix, or a relative `href` climbs above it. Or `verify` ran with another prefix than the build. | Join the prefix in the template (`joinBase`), or write the link document-relatively. Run `verify` with the build's prefix ([links under a prefix](content.md#links-under-a-prefix)). |
| `pnpm run verify`: ``… is relative and needs a source page (`from`) to resolve against`` | A document-relative `href` was passed without the page it is written on. | Add `from`: the document, or `{ path: '/' }` for the landing page. |
| The build stops: `base "…" holds a percent-escape (canonical form "…")` | The prefix holds `%`, a non-ASCII character or a reserved character, which Astro 7.4.1 cannot serve. | Spell the prefix with letters, digits, `-`, `.`, `_` and `~` ([the site prefix](content.md#the-site-prefix)). |
| The build stops: `… site base "/…" is not the catalog's base "/…"` | The surfaces and the catalog were given different prefixes. | Derive both, and Astro's `base`, from one constant. |
| Pages under the prefix load, and `/kestrel` without the slash answers `404` | The host does not redirect the bare prefix. | Add the redirect to `/kestrel/` in the host's configuration ([hosting under a prefix](publishing.md#hosting-under-a-prefix)). |

### Missing component fallbacks

| Symptom | Cause | Fix |
|---|---|---|
| The build stops: `…: uses <Name> but it is not registered in the component registry` | An `.mdx` file uses a component that `src/lib/components.ts` does not register, so `/llms-full.txt` cannot say what it means. | Register it with a `textFallback` ([content](content.md#markdown-or-mdx)). |
| The build stops on an empty text fallback | `textFallback` returned nothing for those props. | Make the fallback return the component's meaning as text. |
| `pnpm run verify`: `<Note note="…"> text is not rendered` | The design's component dropped or replaced a prop the author wrote. | Render every prop inside `<article data-authored-content>` ([design](design.md#the-rule-that-binds-a-design-authored-content-is-not-rewritten)). |
| ``Expected component `Note` to be defined`` at build time | The page route does not pass the component to `<Content components={{ … }} />`. | Pass every component the content uses. |
