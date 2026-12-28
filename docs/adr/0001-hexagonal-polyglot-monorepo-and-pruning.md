# ADR 0001: Hexagonal Polyglot Monorepo and Fold-Down Pruning

- **Status**: Accepted
- **Date**: 2026-12-28

## Context
Teams adopting a new product repository often choose between maintaining separate single-language starter repos (which drift quickly) or copying a bloated monorepo (which drags unwanted services, dependencies, and failing CI jobs).

## Decision
1. Organize Ivaldi Forge as a single **Hexagonal** (`domain/` -> `ports/` -> `adapters/` -> `api/`) polyglot monorepo covering four backends (`python`, `rust`, `java-quarkus`, `node`), three clients (`web`, `ios`, `android`), and dual-cloud IaC (`aws`, `gcp`).
2. Keep `domain/` pure with zero cloud-SDK, HTTP, or framework imports so business logic and agent/RAG algorithms remain portable and testable offline.
3. Implement **Skíðblaðnir pruning** via `scripts/init-project.sh`: teams delete unselected stacks and choose `--compute k8s|serverless|both` on Day 1.
4. Make both `scripts/verify-all.sh` and `.github/workflows/ci.yml` **prune-aware**: every stack job checks `[ -d <dir> ]` and skips cleanly while the four aggregate CI gates pass.

## Consequences
- **Positive**: One hardened template governs all stacks; downstream repos stay minimal and green from the first commit.
- **Negative**: Maintaining pruning logic in `scripts/init-project.sh` requires an automated dry-run smoke test in CI so renames/moves stay synchronized.
