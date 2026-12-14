# Building a project on manifold

**The consumer guide is now the [consumer manual](manual/README.md).** Start at
[getting started](manual/getting-started.md). It takes an empty directory to a
verified project site, and manifold's CI executes it on every change.

| You want to | Read |
|---|---|
| start a site | [manual/getting-started.md](manual/getting-started.md) |
| organize content: collections, URLs, navigation, drafts, MDX, downloads | [manual/content.md](manual/content.md) |
| design it: landing page, layouts, components | [manual/design.md](manual/design.md) |
| publish it: metadata, machine surfaces, verification, CI, deployment | [manual/publishing.md](manual/publishing.md) |
| serve it at a domain root or under a path prefix such as `/my-site` | [manual/content.md § The site prefix](manual/content.md#the-site-prefix), [manual/publishing.md § Hosting under a prefix](manual/publishing.md#hosting-under-a-prefix) |
| upgrade manifold, or fix a failing build | [manual/upgrading.md](manual/upgrading.md) |
| build a dated-post publication (a blog, a logbook) | [manual/posts.md](manual/posts.md) |

This path is kept for backward compatibility with older links. Previously this
file was the single post-API guide written against the `examples/tidepool`
fixture; that text now lives at [manual/posts.md](manual/posts.md). The
structure is recorded in
[SPECS.md § Canonical document paths](SPECS.md#canonical-document-paths).

## Where each old section went

The headings below keep the old section anchors, so an old link still lands
here, next to its new location.

### What you supply, what manifold owns

[manual § What you own, and what manifold owns](manual/README.md#what-you-own-and-what-manifold-owns).
Post sites: [posts](manual/posts.md#what-you-supply-what-manifold-owns).

### 1. Create the project

### 1a. An external consumer — install the package

Verified archive installation, exact pins, `pnpm-workspace.yaml`, `tsconfig.json`, and
`pnpm install` then `pnpm install --frozen-lockfile`: [getting started](manual/getting-started.md).
The post site's own manifest:
[posts § 1a](manual/posts.md#1a-an-external-consumer--install-the-package).

### 1b. Inside the manifold repository — the `examples/tidepool` fixture

[posts § 1b](manual/posts.md#1b-inside-the-manifold-repository--the-examplestidepool-fixture).

### 2. Supply identity — `src/consts.ts`

Post sites: [posts § 2](manual/posts.md#2-supply-identity--srcconststs).
Project sites: [content § Identity and origin](manual/content.md#identity-and-origin).
Both: the optional path prefix, `base`, beside the bare-origin `site`, in
[content § The site prefix](manual/content.md#the-site-prefix).

### 3. Add content — `src/content.config.ts`

Post sites: [posts § 3](manual/posts.md#3-add-content--srccontentconfigts).
Project sites: [content](manual/content.md).

### 4. Supply HTML templates

Post sites: [posts § 4](manual/posts.md#4-supply-html-templates).
Project sites: [design](manual/design.md).

### 5. Wire the machine surfaces

Post sites: [posts § 5](manual/posts.md#5-wire-the-machine-surfaces).
Project sites: [publishing § Machine surfaces](manual/publishing.md#machine-surfaces).

### 6. Register your own components

Post sites: [posts § 6](manual/posts.md#6-register-your-own-components).
Project sites: [content § Markdown or MDX](manual/content.md#markdown-or-mdx).

### 7. Verify

### 7a. As an external consumer — the one you want

Post sites: [posts § 7a](manual/posts.md#7a-as-an-external-consumer--the-one-you-want).
Project sites, including exactly what is and is not checked:
[publishing § Verify](manual/publishing.md#verify-what-is-checked-and-what-is-not).

### 7b. Inside the manifold repository — the in-repo harness

[posts § 7b](manual/posts.md#7b-inside-the-manifold-repository--the-in-repo-harness).

### 8. Upgrade manifold

[upgrading](manual/upgrading.md).
