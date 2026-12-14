# CI is orchestration — stages, rules, and `make` calls; the logic lives here, so
# the commands a developer runs are the ones CI runs.
#
# manifold is a library: it produces an installable package archive, not an
# image or a service. There is deliberately no container build, deploy tree, or
# runtime smoke test.

.PHONY: help install bootstrap build lint test test-package check check-unit check-integration \
        check-archive check-project-site check-guide check-consumer-pins check-specs check-ci \
        pack verify-archive retain-tag-archive check-release-tag check-legacy-version check-release-eligibility clean

help: ## List the targets
	@grep -hE '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  %-18s %s\n", $$1, $$2}'

install: bootstrap ## Install from the committed lockfile

bootstrap: ## Install from the committed lockfile
	test "pnpm@$$(pnpm --version)" = "$$(node -p 'require("./package.json").packageManager')"
	pnpm install --frozen-lockfile

build: ## Compile the package to packages/engine/dist
	pnpm run build:manifold

lint: build ## Type-check the package and public API examples, and validate generated pins
	pnpm --filter @maquinista-dev/manifold run check
	node scripts/required-consumer-pins.mjs --check

test-package: build ## Run the package's own node --test suites
	pnpm --filter @maquinista-dev/manifold run test

check-unit: ## Build, type-check, and run the package's own node --test suites
	pnpm run check:manifold

check-integration: ## Run the conformance harness over examples/tidepool
	pnpm run check:consumers

check-archive: ## Verify archive bytes and exercise integrity and registry-refusal controls
	pnpm run check:archive

check-project-site: ## Build examples/project-site outside the repository against the verified package archive
	pnpm run check:project-site

check-guide: ## Run the consumer manual: materialize its tutorial outside the repository and build it from a packed tarball
	pnpm run check:guide

check-consumer-pins: ## Resolve the strict fixture and the other consumer manifests lock-only against the verified package archive, under the declared pnpm
	pnpm run check:consumer-pins

check-specs: ## Model-check the TLA+ specs and assert each was edited with its prose
	pnpm run check:specs

check-ci: ## Check the repository CI contract (required when .gitlab-ci.yml is present)
	@if [ -f scripts/test/ci-config.test.mjs ]; then \
		node --test scripts/test/ci-config.test.mjs; \
	elif [ -f .gitlab-ci.yml ]; then \
		echo "check-ci: FAIL — .gitlab-ci.yml is present but scripts/test/ci-config.test.mjs is missing" >&2; \
		exit 1; \
	else \
		echo "check-ci: skipped (public snapshot without .gitlab-ci.yml)"; \
	fi

test: check check-ci ## Run the verification suites and CI contract check

check: ## Run all seven verification suites with one archive
	pnpm run check:all

MANIFOLD_PACK_DIRECTORY ?= .manifold-archive/test

pack: ## Build one test tarball, its inventory and its checksums
	node scripts/package-archive.mjs pack "$(MANIFOLD_PACK_DIRECTORY)"

verify-archive: ## Verify the tarball and its metadata without rebuilding
	node scripts/package-archive.mjs verify "$(MANIFOLD_PACK_DIRECTORY)"

retain-tag-archive: ## Verify and retain the existing archive on its protected tag pipeline
	node scripts/package-archive.mjs retain "$(MANIFOLD_PACK_DIRECTORY)"

check-release-tag: ## Check that CI_COMMIT_TAG matches the package version
	node scripts/package-archive.mjs check-tag "$$CI_COMMIT_TAG"

check-legacy-version: ## Check the selected archive and the retired registry for the candidate version
	node scripts/package-archive.mjs check-legacy-version "$(MANIFOLD_PACK_DIRECTORY)" "$$CI_COMMIT_TAG"

check-release-eligibility: ## Check a retained tag archive and legacy version availability
	node scripts/package-archive.mjs check-release-eligibility "$(MANIFOLD_PACK_DIRECTORY)" "$$CI_COMMIT_TAG"

clean: ## Remove build output
	rm -rf packages/engine/dist examples/tidepool/dist examples/tidepool/.astro .manifold-archive
