# ADR 0002: Standard SHA-1 Git, 12-Char Short SHAs, and Native Toolchains

- **Status**: Accepted
- **Date**: 2026-12-28

## Context
SHA-256 Git repositories break standard GitHub Actions checkouts (`actions/checkout@v4`) and several third-party integrations. Long commit SHAs (40–64 characters) also breach Kubernetes and Cloud Run 63-character label value limits when prefixed or suffixed.

## Decision
1. Use **standard SHA-1 Git** across the repository and all downstream templates so `actions/checkout@v4` and ecosystem tools work without custom workarounds.
2. Derive deployment labels and image tags from **12-character short SHAs** (`SHORT_SHA=${GITHUB_SHA:0:12}`), guaranteeing safe compliance with Kubernetes and GCP label limits.
3. Prefer **native package/workspace toolchains** pinned via `.mise.toml` (native npm workspaces, `uv`/Python 3.12, Cargo/Rust 1.85, Maven/Temurin 21, Gradle 8.12 with headless `:core:test`, Swift 6 `Package.swift` + XcodeGen).
4. Provide `--docker` fallback in `scripts/verify-all.sh` so contributors without every runtime installed locally can still run full verification deterministically.

## Consequences
- **Positive**: Zero checkout hacks in CI, predictable label compliance across AWS/GCP/K8s, and fast local verification via Docker fallback.
- **Negative**: Developers wanting native speed for all seven languages should install toolchains via `mise install`.
