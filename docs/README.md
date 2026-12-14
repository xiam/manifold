# manifold documentation

Three documents, the consumer manual, and two reference directories, each with
one job. Start with the one that matches what you are doing.

| Document | Read it when |
|---|---|
| **[manual/README.md](manual/README.md)** | You are building a site on manifold. The consumer manual: [getting started](manual/getting-started.md) (executed by `pnpm run check:guide`), content, design, [theme authoring style guide](manual/theme-guide.md), authoring standards, publishing and verification, upgrading and troubleshooting, and the post API. |
| [INTEGRATION.md](INTEGRATION.md) | You followed an old link. The former consumer guide's path, kept as an entrypoint that maps each old section to its place in the manual. |
| **[SPECS.md](SPECS.md)** | You need to know *why* the boundary is where it is. Which division owns each responsibility, which dependency edges are legal, how the package is named, versioned, and distributed. This is the contract; changes here are argued against it. |
| **[DEPLOYMENT.md](DEPLOYMENT.md)** | You are cutting a release, or a release went wrong. How to verify the archive and prepare it for an owner-authorized release. |
| **[reference/README.md](reference/README.md)** | You are calling an API whose contract is larger than its signatures — the [document catalog](reference/documents.md), [document surfaces](reference/document-surfaces.md), [document navigation](reference/navigation.md), [posts and their build checks](reference/posts.md), [rendering and the feed sanitiser](reference/render.md), [tools and CLI](reference/tools.md), [packaged themes](reference/themes.md), and [Astro integration](reference/astro.md). Exported names, what each refuses, and type-checked examples. |
| **[design/README.md](design/README.md)** | You want the decision behind a decision — the alternatives that were rejected and why. |

## Two things worth knowing before you read any of them

**New versions use verified archives on GitHub Releases.** See the
[distribution contract](SPECS.md#archive-distribution).

**`packages/engine` is the package's path.** The product is called manifold
everywhere it is named; `engine` survives only as that directory path.

## Related

- [`../specs/Publication.tla`](../specs/Publication.tla) — the checked model of
  archive preparation and release, paired with
  [the publication contract](DEPLOYMENT.md#publication-contract).
- [`../CHANGELOG.md`](../CHANGELOG.md) — the release note, one entry per
  version. It lives at the root rather than here because it is read by consumers
  deciding whether to upgrade, not by people reading the contract; the manual's
  [upgrading](manual/upgrading.md) chapter and DEPLOYMENT.md's pre-flight both
  point at it.
- [`../README.md`](../README.md) — the repository front door.
- [`../CONTRIBUTING.md`](../CONTRIBUTING.md) and [`../SECURITY.md`](../SECURITY.md) — contribution and security reporting policies.
