# Preparing and releasing manifold archives

Build and check a test archive with `make bootstrap` and `make pack`. The
result in `.manifold-archive/test/` contains the versioned installable
`.tgz`, `archive.json`, `SHA256SUMS` and `SHA512SUMS`. Use a fresh destination
for a second pack by setting `MANIFOLD_PACK_DIRECTORY`. Run `make verify-archive`
to verify an existing bundle without rebuilding it. Use `pnpm run check:all`
to exercise the archive through the packed consumer, executable guide and
strict consumer resolution gate.

Test archives are for local and CI verification. They are ineligible for
release. The protected-tag job retains a separate artifact from the same
pipeline after all blocking checks succeed. Its retention alone establishes
neither release authorization nor version availability. During preparation,
run ordinary checks and rehearse the eligibility and attachment procedure
without creating tags, Releases or assets.

## CI and release configuration

CI runs Node `22.22.2` and bootstraps pnpm `12.28.0` through Corepack, then
checks both versions. `make pack` produces one tarball in the build job.
Consumer gates compare the file reference, version and SHA-512 in the pnpm lock
with the same verified archive.

The release pipeline requires a protected version tag (`v<version>`). The final
tag job checks version equality, the archive's source revision and integrity,
and retains the existing bytes with a `protected-tag.json` record. It depends
on the build, lint, test, consumer pins and formal specs jobs. CI has no
registry or GitHub publication jobs; source export and release asset attachment
are separate owner-authorized operations.

## Public GitHub Release asset convention

Public releases target **`xiam/manifold`** (`https://github.com/xiam/manifold`).
Each published version `v<VERSION>` attaches three verified files to its GitHub
Release:

```text
https://github.com/xiam/manifold/releases/download/v<VERSION>/maquinista-dev-manifold-<VERSION>.tgz
https://github.com/xiam/manifold/releases/download/v<VERSION>/SHA256SUMS
https://github.com/xiam/manifold/releases/download/v<VERSION>/SHA512SUMS
```

GitHub's auto-generated source tarballs are separate from the installable
package archive and are never substituted for it.

**GitHub immutable releases prerequisite.** Enabling GitHub's immutable
releases setting on `xiam/manifold` is a separate repository-owner operation in
GitHub repository settings; do not assume or claim it is enabled until the
owner verifies and records it.

## Owner release procedure

Use this procedure once the export plan and release authorization are
recorded. Source snapshots are exported separately from compiled release
archives; the release owner attaches the verified package archive to GitHub
Releases.

1. Record the owner authorization, the exact GitHub repository (`xiam/manifold`),
   the reviewed source merge SHA, the manifest version and the matching
   `v<version>`. Check that the merge pipeline is green. In
   [CHANGELOG.md](../CHANGELOG.md), check the entry's class against the
   [compatibility table](SPECS.md#versioning-and-compatibility).
2. Establish availability of the version before tagging. Known releases from
   `0.1.0` through `0.4.0` are permanently reserved. From an exact checkout of
   the reviewed merge SHA, supply the operator-configured
   `MANIFOLD_LEGACY_REGISTRY_HOST` and `MANIFOLD_LEGACY_REGISTRY_PROJECT_ID`
   environment variables (kept in operator configuration; the check fails
   closed when either is unset) and run the legacy-version occupancy check
   against the downloaded merge bundle:

   ```bash
   TAG="v0.5.0"
   MERGE_PACK_DIR="/path/to/downloaded-merge-bundle"
   CI_COMMIT_TAG="$TAG" \
     MANIFOLD_PACK_DIRECTORY="$MERGE_PACK_DIR" \
     MANIFOLD_LEGACY_REGISTRY_HOST="$MANIFOLD_LEGACY_REGISTRY_HOST" \
     MANIFOLD_LEGACY_REGISTRY_PROJECT_ID="$MANIFOLD_LEGACY_REGISTRY_PROJECT_ID" \
     make check-legacy-version
   ```
   In `xiam/manifold` on GitHub, use owner access to check the Releases list,
   including drafts, and the tag list for `v<VERSION>`. Stop for an existing
   release or a tag that fails to match the approved source export. If the
   repository, permissions or authoritative results are unavailable, stop. A
   missing page without confirmed access is insufficient evidence.
3. Once the owner has recorded the tag decision, create the protected release
   tag `v<VERSION>` on that merge SHA. Wait for the tag pipeline to succeed.
   Confirm the approved public source export for that SHA and that the GitHub
   release tag identifies the recorded exported revision. Because public source
   exports are history-free snapshots, the exported Git commit SHA differs from
   the source repository SHA; use the recorded export mapping to verify the
   association.
4. Download the bundle from the successful **protected-tag-archive** job for
   the exact protected tag and source SHA. From the checkout of that SHA run:

   ```bash
   TAG="v0.5.0"
   TAG_PACK_DIR="/path/to/downloaded-tag-bundle"
   make verify-archive MANIFOLD_PACK_DIRECTORY="$TAG_PACK_DIR"
   CI_COMMIT_TAG="$TAG" \
     MANIFOLD_PACK_DIRECTORY="$TAG_PACK_DIR" \
     MANIFOLD_LEGACY_REGISTRY_HOST="$MANIFOLD_LEGACY_REGISTRY_HOST" \
     MANIFOLD_LEGACY_REGISTRY_PROJECT_ID="$MANIFOLD_LEGACY_REGISTRY_PROJECT_ID" \
     make check-release-eligibility
   ```

   Match the retention record's source, pipeline and job identifiers to the tag
   pipeline. Record the CI job URL, archive filename, byte length and both
   digests. Reconfirm version availability on `xiam/manifold` immediately before
   opening the draft. An expected tag introduced by the approved source export
   is allowed only when its exported revision matches exactly and the version
   has no release.
5. In `xiam/manifold`, create one draft Release for the exact tag `v<VERSION>`.
   Attach the CI bundle's `maquinista-dev-manifold-<VERSION>.tgz`,
   `SHA256SUMS` and `SHA512SUMS` directly from that download. Keep the original
   verified bundle for comparison. Leave GitHub's generated source archive
   separate from the installable asset. Download the attached files into a new
   directory and compare the archive length and both digests against the
   original verified CI values. Compare the downloaded checksum files with the
   originals. Publish the draft only after all comparisons succeed.
6. Independently download the release assets again from
   `https://github.com/xiam/manifold/releases/download/v<VERSION>/` as a
   consumer would. In that download directory run:

   ```bash
   sha256sum --check SHA256SUMS
   sha512sum --check SHA512SUMS
   ```

   Compare the checksum files byte for byte with the originals and the tarball
   byte length with the recorded CI length. Record the release URL, source
   mapping, asset filename and verified digests. Publication reaches completion
   after this download agrees. A consumer pin update, when requested, has its
   own review and merge.

### Interrupted or incorrect attachment

After an interruption, inspect the exact repository (`xiam/manifold`), tag,
draft and assets before any retry. Resume only a draft attributable to the
recorded authorized release attempt. Download and verify each existing
attachment against the original CI files. Add only a missing file with its
exact verified bytes. If an existing asset differs, the source mapping is
unclear or ownership is ambiguous, stop. If the release is already public,
verify the published downloads and record the result. Write access or a missing
client receipt alone cannot authorize another attempt.

Published GitHub assets are immutable. Correct a bad asset through a reviewed
successor version or a consumer pin revert. Preserve published assets at their
existing URLs. Existing retired legacy versions (`0.1.0`–`0.4.0`) remain
immutable and preserved for consumers that still pin them. Roll back repository
preparation changes through reviewed source changes.

## Publication contract

`specs/Publication.tla` models archive verification, protected-tag retention,
owner attachment, and completion after an independent verified download. It
requires exact identity, verified bytes, a recorded owner decision and fresh
evidence from both destinations. Its mutants exercise ordinary archive
admission, missing authorization, unavailable or occupied version evidence,
different attachment bytes, unchecked downloads and asset replacement. CI
checks the model and paired prose with `make check-specs`.

<!-- prose-internal: public documentation cleanup adds the confirmed xiam/manifold asset URL convention and immutable-releases prerequisite note and removes internal host/issue links; Publication.tla's modeled states, transitions, and invariants are unchanged. -->
