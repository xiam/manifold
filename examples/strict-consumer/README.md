# Strict consumer fixture

`package.json` pins manifold, its three peers, the companion integrations
and each obligation in the shipped pin contract. The standalone configuration
uses the same strict rules as the consumer tutorial.

`pnpm run check:consumer-pins` copies the manifest and config outside the
workspace, points manifold at the verified archive, runs
`pnpm install --lockfile-only --no-frozen-lockfile`, and checks the resulting
peer graph and archive integrity. The proof neither installs modules nor
builds a site.

When a peer moves, update this fixture, regenerate the consumer pin contract
and update the excerpt in the [upgrade chapter](../../docs/manual/upgrading.md).
