# Publishing: metadata, machine surfaces, verification, CI and deployment

This chapter covers everything between "the content is written" and "the site is
online": what goes in each page's `<head>`, which machine-readable files the site
publishes, exactly what verification checks, how CI runs it, and who deploys.
Every fixture excerpt is checked by `pnpm run check:guide`. So are the CI sequence
and the recipe: both must run exactly the commands the
[tutorial](getting-started.md#6-every-build-from-now-on) runs.

The exported names are in the
[surfaces reference](../reference/document-surfaces.md) and the
[navigation reference](../reference/navigation.md#checking-the-build-output).

## Page metadata

Each document page states its canonical URL, Open Graph tags, `twitter:card` and
JSON-LD. `buildDocumentDiscovery` builds them, and `createDocumentPageProps`
(`@maquinista-dev/manifold/astro`) calls it once per page:

<!-- manual:excerpt from="packages/engine/src/astro/helpers.ts" -->
```ts
    discovery: buildDocumentDiscovery({
      page: { url: new URL(joinBase(site.base, path), site.site), title, description },
      structuredData: { type, document, ...(organization ? { organization } : {}) },
      site,
    }),
```

- **The schema type is your explicit claim.** Every call names `WebPage` or
  `TechArticle`; there is no default in `buildDocumentDiscovery`. `og:type`
  follows it: `article` for `TechArticle`, `website` for `WebPage`. The fixture
  calls guides and manual chapters technical articles, and examples pages:

  <!-- manual:excerpt from="examples/project-site/src/site.ts" -->
  ```ts
  export const SCHEMA_TYPES: Readonly<Record<string, DocumentSchemaType>> = {
    guides: 'TechArticle',
    manual: 'TechArticle',
    examples: 'WebPage',
  };
  ```

- **No person, no publication date.** Document JSON-LD never contains `Person`,
  `BlogPosting`, `ProfilePage` or `datePublished`. Its only date is
  `dateModified`, and only when the document declares `updatedDate`.
- **An organization is the only identity, and it is optional.** With
  `organization`, it becomes the `author` and the `publisher`. A wrong identity
  claim is worse than none, so a blank name or a non-`http(s)` URL is refused.
- **The canonical is yours.** `page.url` is the catalog path under your
  [site prefix](content.md#the-site-prefix), on your origin:
  `new URL(joinBase(SITE.base, path), SITE.site)`. At the root prefix
  `joinBase` returns the path unchanged. manifold builds no page URL here
  either. Astro's `Astro.url` already carries the prefix at build time.

`@maquinista-dev/manifold/themes/Head.astro` renders the result, shared by both
packaged themes because metadata is content.

## Machine surfaces

Each surface is a route you choose to enable — either by opting into it in
`manifoldDocs({ routes })` (`@maquinista-dev/manifold/astro`) or by writing an
explicit route under `src/pages/` using `createSurfaceHandlers` or the raw
`@maquinista-dev/manifold/surfaces` renderers. The fixture opts into all of
these:

| URL | Opt-in flag (`routes`) | Generator |
|---|---|---|
| `/llms.txt` | `llms: true` | `renderDocumentLlmsIndex` |
| `/llms-full.txt` | `llmsFull: true` | `renderDocumentLlmsFull` |
| `/<collection>/<id>.md`, `.mdx` | `sources: true` | `renderDocumentSource` |
| `/robots.txt` | `robots: true` | `renderRobots` |
| `/sitemap-index.xml` | Astro's `@astrojs/sitemap` integration (`sitemap: true`) | none: not a manifold API |

The two `llms` files are at **fixed paths**, one pair per site. Both list every
published document at its catalog URL, in catalog order, under your collection
headings, with the content licence and its summary lines. The full text flattens
MDX through your component registry:

<!-- manual:excerpt from="packages/engine/src/astro/helpers.ts" -->
```ts
    llmsFull: {
      async GET(): Promise<Response> {
        const { catalog } = await loadSite();
        return renderDocumentLlmsFull({
          catalog,
          site,
          registry: components,
          ...(titles ? { collectionTitles: titles } : {}),
        });
      },
    },
```

A raw source is published only for a document whose `resolveSource` granted
one. The index states each `Source:` endpoint under its own document, and states
that a document without that line has no published source. Downloads and
external references are listed as links, and their content is never included.
Drafts are excluded by every surface on its own.

A site with dated posts composes them into the same two files. See
[posts and documents together](content.md#posts-and-documents-together). RSS stays
posts-only.

**Under a prefix, the paths in the table stay and the URLs move.** The routes
write the same files into `dist/`, and the host serves them under the prefix:
`/kestrel/llms.txt`, `/kestrel/robots.txt`, `/kestrel/sitemap-index.xml`. Every
absolute URL a surface emits is the origin, then the prefix, then the
prefix-free path:

- `llms.txt` and `llms-full.txt`: every document, raw-source and download URL,
  and the link from each file to the other;
- the RSS feed of a post site: the channel link, each item's link and guid, and
  the base that relative URLs in an item resolve against
  ([posts](posts.md#2-supply-identity--srcconststs));
- `robots.txt`: the `Sitemap:` URL, and an `Allow:` line that names the prefix's
  root (`/kestrel/`) rather than `/`;
- the sitemap: `@astrojs/sitemap` joins Astro's `base` onto `site` itself.

**`robots.txt` is advisory under a prefix.** A crawler reads only the origin's
`/robots.txt`, and the host mounts `dist/` at the prefix. So the generated file
takes effect only if the host serves it, or merges it, at the origin root. It
claims only the prefix, so merging it states no rule about paths this site does
not own.

## Verify: what is checked, and what is not

`pnpm run verify` runs `manifold verify` (`@maquinista-dev/manifold/tools`) with
your site's `manifold.verify.ts` over `dist/`, after the build. **The policy is
yours.** manifold's pure `/verify` subpath stays I/O-free; `manifold verify`
walks `dist/`, rebuilds the catalog from your content files and `src/catalog.ts`
so the build and the check cannot disagree about a URL, calls the pure checks,
and fails on any finding:

<!-- manual:excerpt from="packages/engine/src/tools/verify-site.ts" -->
```ts
  findings.push(
    ...catalogOutputsEmitted(catalog, inventory),
    ...draftOutputsAbsent(catalog, inventory),
    ...referenceTargetsResolve(catalog, references, {
      inventory,
      renderedIds: (doc) => ids.get(pairKey(doc)),
    }),
  );
```

**Checked.** manifold's functions:

| Check | Fails when |
|---|---|
| `catalogOutputsEmitted` | a published page, a granted source of a published document, or a local download is missing from `dist/` |
| `draftOutputsAbsent` | a draft's page or source file is present. It compares exact resolved paths, never a substring of the id |
| `referenceTargetsResolve` over `navigationReferences` | a navigation leaf does not resolve to an emitted, published target |
| `referenceTargetsResolve` over your own references | a structured reference (here: each `related:` entry and each landing `href`) does not resolve. A fragment is checked against the ids the page actually rendered, **only when `renderedIds` supplies them** for that page |

A structured `href` must be written in canonical form, exactly as a browser's
`URL` parser would serialize it. It is either an absolute `http(s)` URL with
`new URL(href).href === href`, or a site-root path with
`new URL(href, site).href === site + href`. A backslash, `https:/x`, an uppercase
host, a default `:443`, a dot segment or a page-relative path is refused, and the
finding names the spelling the parser reads. External `https:` links are checked
for syntax only. A document-relative `href` (`../x/`) is accepted only when the
reference names the page it is written on in `from`; see
[the API reference](../reference/navigation.md#referencetargetsresolve).

**Under a prefix**, pass the href the page renders, with the prefix joined, and
run `pnpm run verify` with the same prefix as the build it checks (in the
fixture, the same `PROJECT_SITE_BASE`). A
local link outside the prefix is a finding: "names a path outside the site
prefix". The prefix is removed before the inventory lookup, because `dist/` has
no prefix directory. The link rules are in
[links under a prefix](content.md#links-under-a-prefix).

The fixture's script adds its own policy on top: the fixed surfaces exist, no
`.txt` or `.xml` surface names a draft URL, `/llms.txt` lists every published
document, every page states its canonical URL and has JSON-LD, the
authored-content rule from [design](design.md#the-rule-that-binds-a-design-authored-content-is-not-rewritten)
holds, the landing page renders its copy, every page typesets exactly the
formulas it lists, with a local KaTeX stylesheet and fonts
([mathematics](content.md#mathematics)), and every page shows exactly the
diagrams it lists, as local images with their alt text and descriptions,
generated from sources its provenance manifest still matches
([diagrams](content.md#diagrams)), and every page shows exactly the local
images it lists, with their alt text or decorative declaration, captions,
intrinsic sizes and every emitted `src` and `srcset` file
([images](content.md#images)).

**Not checked.** None of these is checked by manifold or by the fixture's script:

- **links written in Markdown or MDX prose**. Nothing crawls page bodies;
- **whether an external URL still resolves**. Nothing is ever fetched;
- links inside your own components, and anything else you do not pass in;
- whether every URL in your built pages stays under the prefix. manifold's own
  CI scans its fixtures' `dist/` for same-origin URLs outside the prefix, but
  that scan is a check in manifold's repository, not a `verify` export;
- a fragment into a page for which `renderedIds` returns nothing;
- how a typeset formula looks in a browser. The mathematics check proves
  structure, MathML and assets, not rendering;
- how a diagram looks, or that a figure says what its author meant. The
  diagram check proves structure, accessible text and current provenance, and
  `manifold figures build` (or `pnpm run figures:build`) proves that a changed
  figure source compiles;
- how an image looks, or whether its alt text is a good description. The
  image check proves that the author's words and files reach the reader.

**This is not a link checker.** Do not describe it as one. To have a link
checked, keep it in data: navigation, `related:`, landing copy. Prose-link
crawling is out of scope so builds remain offline and deterministic.

**Build-time admission is a check too.** Before `verify` runs, the build has
already refused colliding or malformed URLs (`buildDocumentCatalog`), navigation
that names a missing document or a draft (`buildNavigation`), a duplicate heading
id (`tableOfContents`), and an MDX component with no text fallback
(`renderDocumentLlmsFull`).

**Prove it can fail.** A check you have only seen pass proves nothing. Point a
`related:` entry at a heading that does not exist, rebuild, and confirm that
`pnpm run verify` names it. manifold's CI does exactly this to the tutorial.

## A CI sequence, in any provider

Your CI is yours. manifold ships no CI component, include or required pipeline.
Whatever runs your builds needs Node at or above your floor (`>=22.22.0`),
pinned `pnpm@12.28.0`, and — on a clean checkout where `package.json` points to
`file:../releases/maquinista-dev-manifold-0.5.0.tgz` — a step that downloads
and checksum-verifies the exact release archive (`maquinista-dev-manifold-0.5.0.tgz`,
`SHA256SUMS`, and `SHA512SUMS` from
`https://github.com/xiam/manifold/releases/download/v0.5.0/`) into `../releases/`
before running the frozen install:

<!-- manual:skip reason="archive download/verification runs before frozen install on clean CI checkouts; check:guide stages the freshly built test archive in releases/" -->
```sh
mkdir -p ../releases
curl -fsSL -o ../releases/maquinista-dev-manifold-0.5.0.tgz https://github.com/xiam/manifold/releases/download/v0.5.0/maquinista-dev-manifold-0.5.0.tgz
curl -fsSL -o ../releases/SHA256SUMS https://github.com/xiam/manifold/releases/download/v0.5.0/SHA256SUMS
curl -fsSL -o ../releases/SHA512SUMS https://github.com/xiam/manifold/releases/download/v0.5.0/SHA512SUMS
(cd ../releases && sha256sum --check SHA256SUMS && sha512sum --check SHA512SUMS)
```

Once `../releases/maquinista-dev-manifold-0.5.0.tgz` is staged and verified,
run this sequence from the checked-out repository with its committed lockfile:

<!-- manual:commands of="ci" -->
```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run build
pnpm run verify
```

Then keep `dist/`: it is the whole site. A job that fails any step must not
publish anything. Because `@maquinista-dev/manifold` is installed from a
verified GitHub Release archive with integrity recorded in `pnpm-lock.yaml`,
CI needs no private registry credentials or `.npmrc` file.

## An illustrative GitHub Actions recipe

One recipe, for a site repository hosted on GitHub. It is documentation to copy
and adapt. It is not a reusable workflow, action, or template, and no manifold
change will ever edit your copy.

<!-- manual:recipe id="github-actions" -->
```yaml
# .github/workflows/site.yml — illustrative, for YOUR site's repository. Adapt it.
name: Build and verify site
on:
  pull_request:
  push:
    branches: [main]

jobs:
  site:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "22.22.2"
      - name: Enable pinned pnpm
        run: |
          corepack enable pnpm
          corepack install
          test "$(pnpm --version)" = 12.28.0
      - name: Download and verify Manifold release archive
        run: |
          mkdir -p ../releases
          curl -fsSL -o ../releases/maquinista-dev-manifold-0.5.0.tgz https://github.com/xiam/manifold/releases/download/v0.5.0/maquinista-dev-manifold-0.5.0.tgz
          curl -fsSL -o ../releases/SHA256SUMS https://github.com/xiam/manifold/releases/download/v0.5.0/SHA256SUMS
          curl -fsSL -o ../releases/SHA512SUMS https://github.com/xiam/manifold/releases/download/v0.5.0/SHA512SUMS
          (cd ../releases && sha256sum --check SHA256SUMS && sha512sum --check SHA512SUMS)
      - name: Install, check, build, and verify
        run: |
          pnpm install --frozen-lockfile
          pnpm run check
          pnpm run build
          pnpm run verify
      - uses: actions/upload-artifact@v4
        with:
          name: site-dist
          path: dist/
```

What each part is for:

- **`node-version`** pins an exact Node at or above the site's floor (`>=22.22.0`).
- **Pinned pnpm** enables Corepack and verifies `pnpm@12.28.0` matches the
  manifest before running installs.
- **Download and verify Manifold release archive** restores the exact
  `../releases/maquinista-dev-manifold-0.5.0.tgz` sibling archive that
  `package.json` references (`file:../releases/maquinista-dev-manifold-0.5.0.tgz`)
  and verifies both `SHA256SUMS` and `SHA512SUMS` before frozen install runs on
  a clean checkout.
- **Install, check, build, and verify** runs the tutorial's sequence unchanged.
- **`actions/upload-artifact`** keeps `dist/` for a later deploy job, or for
  download.

**How the recipe is checked.** `pnpm run check:guide` parses it as YAML (duplicate
keys refused) and asserts its structure offline:

- exactly one job, no reusable workflow call (`uses:` at job level), and no
  deployment (`pages`, `environment`, a `deploy` job);
- an exact Node version that satisfies the floor and a pinned pnpm check;
- an archive staging and checksum-verification step placing the exact versioned
  tarball in `../releases/` before the install step;
- zero literal credentials anywhere;
- a run sequence equal to the tutorial's exercised sequence;
- `dist/` retained as an artifact.

## Deployment is yours

manifold ends at `dist/`: plain static files. Where they go, and how, is the
site's decision. That covers any static host, object storage behind a CDN,
GitHub Pages, Cloudflare Workers Static Assets, or your own server. manifold
ships no deployment script, hosted infrastructure or environment, and this
manual does not prescribe one. Whatever you choose:

- deploy only a `dist/` that passed `pnpm run verify` in the same pipeline;
- keep deploy credentials in your CI system's secret store, as masked and
  protected variables, and never in the repository or a log;
- serve `dist/` on the origin that `SITE_ORIGIN` names, at the prefix the
  build was made for: the domain root by default, or the path prefix in `base`
  ([hosting under a prefix](#hosting-under-a-prefix)).

## Hosting under a prefix

**`dist/` has the same shape under a prefix.** Astro 7.4.1 writes `dist/`
without a prefix directory: `dist/index.html` is the page at `/kestrel/`, and
`dist/llms.txt` is served as `/kestrel/llms.txt`. The prefix is only in the URLs
inside the files. So the delivery is still a `dist/` and a server
configuration, and the host does two things:

- **mount `dist/` at the prefix**, so that `/kestrel/guides/quick-start/` serves
  `dist/guides/quick-start/index.html`;
- **redirect the bare prefix**, `/kestrel`, to `/kestrel/`. The build never
  emits this redirect. It is the host's, because only the host answers a
  request for a path outside `dist/`.

**Build for the prefix you deploy at.** A prefixed `dist/` is built for its
prefix. It holds the same files as a root build, except that a hashed asset
under `_astro/` can have another name, because the prefix is in its bytes or in
its hash: a stylesheet names its fonts by prefixed URL, and Astro's image hash
covers `base`. Every page's links carry the prefix too. So you cannot mount a
root build under a prefix, or move a prefixed build to another prefix. Build
once per prefix, and verify that build. manifold's CI builds its fixtures at the
root and at `/kestrel`, and checks both.

One illustrative stanza, for nginx. Like the
[GitHub Actions recipe](#an-illustrative-github-actions-recipe), it is documentation to copy
and adapt, not a supported deployment, and nothing executes it:

<!-- manual:skip reason="illustrative server configuration for your own host; manifold runs no web server and deploys nothing" -->
```nginx
# nginx — illustrative, for YOUR host. Adapt the prefix and the path.
# The bare prefix redirects to the prefix's root page.
location = /kestrel {
    return 301 /kestrel/;
}
# dist/ is mounted at the prefix. Directory URLs serve their index.html.
location /kestrel/ {
    alias /srv/kestrel/dist/;
    index index.html;
}
```

The `robots.txt` that the build writes is served at `/kestrel/robots.txt`,
where crawlers do not read it. Serve or merge it at the origin root if it must
take effect ([machine surfaces](#machine-surfaces)).

## Who can build a public site

A public site is fine. Its visitors need nothing: `dist/` is static HTML and
text, and manifold runs only during the build. Custom layouts emit no executable
scripts at all (only the JSON-LD block); pages built with the optional packaged
`ledger` and `harbor` themes include only the JSON-LD block plus Manifold's
tiny canonical inline progressive-enhancement copy-code script
(`data-manifold-copy`, zero remote fetches, zero rendering runtime).

A build using a verified release archive needs only the archive bundle beside
the repository (or downloaded from GitHub Releases) and no private npm registry
credentials. Keep the dependency pinned in the manifest and lockfile.

- Publishing `dist/` publishes static HTML, CSS, and text with no manifold
  rendering runtime or remote fetches (optional packaged themes ship only their
  self-hosted styles, fonts, and the canonical inline copy-code script).
