---
name: spec-to-pr
description: Turn a feature request into an executable spec, contract-first implementation, permanent tests/evals, and a PR targeting main.
---

# Spec to PR

Use this workflow for any feature, capability, or non-trivial change.

## Steps
1. **Isolate**: Create a dedicated worktree off `origin/main`:
   ```bash
   bash scripts/worktree.sh create <slug>
   cd .worktrees/<slug>
   ```
2. **Draft the Spec**: Copy `specs/templates/feature-spec.md` to `specs/active/<slug>.md`. Define:
   - Goal, non-goals, and affected stacks
   - Contract changes (OpenAPI 3.1, CloudEvents 1.0, MCP `< 8` flat params, A2A)
   - Acceptance criteria & permanent test/eval cases
   - Security / ACL / observability requirements (`allowed_principals`, `traceparent`, `gen_ai.*`)
3. **Contracts First**: Update schemas and fixtures in `contracts/`, then run:
   ```bash
   node --test contracts/validate-contracts.test.mjs && node contracts/validate-contracts.mjs
   ```
4. **Implement Inside Boundaries**:
   - Keep `domain/` pure (zero cloud-SDK or HTTP imports).
   - Propagate W3C `traceparent` across HTTP, SSE, and CloudEvents.
   - Pre-filter `allowed_principals` *before* vector/BM25 scoring.
5. **Add Permanent Tests & Evals**:
   - Add unit/integration tests in the affected stack(s).
   - For RAG or agent changes, add golden cases to `evals/datasets/` and run `make eval`.
6. **Verify Before Push**:
   ```bash
   make verify-changed
   ```
   (Use `make verify-docker` if a toolchain is missing on host.)
7. **Archive Spec & Open PR**:
   - Move `specs/active/<slug>.md` to `specs/completed/<slug>.md` once complete.
   - Push the feature branch and open a PR using `.github/pull_request_template.md`.
   - Ensure all 4 required checks pass: `governance-contracts-evals`, `verify-services`, `verify-apps`, `verify-infra-containers`.
