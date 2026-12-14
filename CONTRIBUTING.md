# Contributing to manifold

Thank you for your interest in contributing to `@maquinista-dev/manifold`.

## Where to report issues and submit changes

- **Bug reports and feature requests:** open an issue at
  <https://github.com/xiam/manifold/issues>.
- **Code and documentation changes:** open a pull request at
  <https://github.com/xiam/manifold/pulls>.
- **Security vulnerabilities:** do **not** open a public issue. Follow
  [SECURITY.md](SECURITY.md) instead.

Public snapshots on GitHub are published from the maintainer's development
repository. Accepted pull requests are reviewed and integrated by maintainers
and appear in subsequent published snapshots.

## Local development

Match the pinned toolchain versions:

- **Node.js:** `22.22.2` (floor `>=22.22.0`)
- **pnpm:** `12.28.0`
- **GNU Make** and a headless **JRE** (for the TLA+ formal checks in `specs/`)

```bash
make bootstrap       # pnpm install --frozen-lockfile
pnpm run check:all   # run all seven verification suites
```

Run `make help` for individual targets (`check-unit`, `check-integration`,
`check-archive`, `check-project-site`, `check-guide`, `check-consumer-pins`,
`check-specs`).

### Conventions

- **Package boundary:** `packages/engine/src` must never import from any
  consumer or example (`pnpm run check:consumers` enforces this).
- **Generated files:** never hand-edit `packages/engine/consumer-pins.json`.
  After changing a peer dependency, lockfile, or `examples/strict-consumer`,
  run `node scripts/required-consumer-pins.mjs --write`.
- **Executable manual:** every fenced code block in `docs/manual/` (except
  `posts.md`) carries a `<!-- manual:… -->` marker verified by
  `pnpm run check:guide`.
- **Formal spec pairing:** `specs/Publication.tla` and `docs/DEPLOYMENT.md`
  are checked as a pair by `pnpm run check:specs`.
- **Versioning:** follow the three-class table in
  [docs/SPECS.md](docs/SPECS.md#versioning-and-compatibility). Any change to an
  exact peer constraint is an incompatible change.

## Licensing

By contributing to `packages/engine`, `scripts/`, or root documentation, you
agree that your contributions are licensed under the MIT License
([LICENSE](LICENSE)).

The example fixtures under `examples/` carry their own grants and third-party
notices — see `examples/tidepool/LICENSE`, `examples/tidepool/LICENSE-CONTENT`,
`examples/tidepool/NOTICE`, `examples/project-site/LICENSE`, and
`examples/project-site/figures/LICENSES.md`.
