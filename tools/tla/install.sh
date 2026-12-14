#!/usr/bin/env bash
# Download and verify the pinned TLA+ Tools jar.
# Idempotent: exits 0 if the jar is already present and its checksum matches.
#
# The jar is gitignored — a 2.2 MB binary in a source tree is a thing that gets
# committed once and then never audited again. It is fetched on demand and
# checked against the pin below, so a corrupted or substituted artifact fails
# closed rather than quietly model-checking with unknown code.
set -euo pipefail

# PIN A STABLE RELEASE ONLY. Do NOT move this to v1.8.0.
#
# `v1.8.0` ("The Clarke release") is a GitHub *pre-release* whose asset tlaplus
# CI re-publishes continuously: the bytes behind that tag change every few days,
# so any SHA256 pin to it goes stale within days.
#
# v1.7.4 ("The Xenophanes release") is the `Latest` non-prerelease, published
# 2024-08-05 and byte-stable since. Nothing here uses a v1.8.0-only feature.
#
# There is no Maven Central fallback: org.lamport:tla2tools does not exist there.
#
# To bump: pick a NON-PRERELEASE tag, then verify the jar before trusting it —
# `Implementation-Vendor: Microsoft Corp.` and `Main-class: tlc2.TLC` in
# META-INF/MANIFEST.MF, tlc2/ + pcal/ + tla2sany/ classes present, no rolling
# Build-TimeStamp, and the digest identical across two independent downloads.
#
# Pinned TLA+ release and verified SHA-256 checksum for reproducible local and CI runs.
# being burned twice by the rolling pre-release tag; it is copied deliberately
# rather than re-derived.
VERSION="v1.7.4"
SHA256="936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88"
URL="https://github.com/tlaplus/tlaplus/releases/download/${VERSION}/tla2tools.jar"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
JAR="${HERE}/tla2tools.jar"

compute_sha256() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | cut -d' ' -f1
    elif command -v shasum >/dev/null 2>&1; then
        shasum -a 256 "$1" | cut -d' ' -f1
    else
        echo "Error: neither sha256sum nor shasum found on PATH." >&2
        exit 1
    fi
}

verify() {
    [ "$(compute_sha256 "$JAR")" = "$SHA256" ]
}

if [ -f "$JAR" ] && verify; then
    exit 0
fi

command -v java >/dev/null 2>&1 || {
    echo "Error: java not on PATH. Install a JRE (e.g. openjdk-17-jre-headless)." >&2
    exit 1
}

echo "Downloading TLA+ Tools ${VERSION} ..."
# Retry transient transport failures: GitHub's release CDN intermittently
# answers 504, and under `set -e` a single one would redden a pipeline that
# changed nothing relevant. --max-time is per attempt; --retry-max-time bounds
# the whole retry window. This does not weaken the pin — the checksum below is
# unchanged, so a substituted artifact still fails closed.
curl -fsSL --max-time 120 \
    --retry 3 --retry-delay 2 --retry-connrefused --retry-max-time 300 \
    -o "${JAR}.tmp" "$URL"
mv "${JAR}.tmp" "$JAR"

if ! verify; then
    echo "Error: SHA256 mismatch for tla2tools.jar" >&2
    echo "  expected: $SHA256" >&2
    echo "  actual:   $(compute_sha256 "$JAR")" >&2
    rm -f "$JAR"
    exit 1
fi

echo "Installed: $JAR"
