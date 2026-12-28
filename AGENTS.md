# Ivaldi Forge — Agent Constitution

Product-agnostic, polyglot monorepo template engineered for Agentic SDLC, Dual-Plane Hybrid RAG, and Multi-Cloud (AWS + GCP) delivery.

## 1. Six-Layer Agentic Harness
1. **Constitution**: This file (`AGENTS.md`, symlinked as `CLAUDE.md`) plus scoped `AGENTS.md` files in `contracts/`, `evals/`, `services/`, `apps/`, `infra/`, and `.github/`. Keep this root file strictly `< 140` lines.
2. **Progressive-Disclosure Skills**: Load workflows on demand from `.agents/skills/*/SKILL.md` (`spec-to-pr`, `autonomous-ship`, `add-capability`, `run-evals`, `init-project`, `parallel-worktree`).
3. **Deterministic Guardrails**: `.agents/hooks/pre-tool-guard.mjs` blocks destructive git/cloud/rm commands and secret reads; `.githooks/pre-commit` blocks staged secrets and syntax errors; `.githooks/pre-push` blocks direct pushes to `main`.
4. **Executable Specs**: Feature work starts in `specs/active/<slug>.md` (from `specs/templates/feature-spec.md`) and moves to `specs/completed/` upon merge.
5. **Contracts & Permanent Evals**: `contracts/` is the single source of truth; `evals/run_evals.py` enforces deterministic RAG Triad, Hybrid RRF Recall@5, ACL zero-leakage, and agent trajectory gates.
6. **Prune-Aware Verification & CI**: `scripts/verify-all.sh` and `.github/workflows/` skip pruned stacks automatically via directory checks and enforce the 4 required status checks on `main`.

## 2. Hard Engineering Rules
- **Hexagonal Boundaries**: Keep `domain/` pure with zero cloud-SDK, HTTP, or framework imports. Depend inward through `ports/` -> `adapters/` -> `api/`.
- **Contracts First**: Update `contracts/` (OpenAPI 3.1, CloudEvents 1.0, MCP `< 8` flat params + `schema_sha256`, A2A Agent Card) *before* modifying service or app implementations.
- **Standard SHA-1 Git**: Never use SHA-256 object format. Use standard short SHAs (12-char limit for GCP/Kubernetes labels).
- **Health Endpoints**: Every service exposes `GET /health` (`200 {"status":"ok"}`) and `GET /ready` (`200 {"status":"ready"}`) on port `8080`. Avoid `/healthz` (reserved on GKE/GFE).
- **Zero Secrets in Code or Git**: Never read or commit `.env*` (except `.env.example`, `.env.sample`, `.env.template`), `*.tfstate*`, `*.tfvars` (except `*.tfvars.example`), service-account JSON, or private keys.
- **Traceability**: Propagate W3C `traceparent` across HTTP, SSE, and CloudEvents. Emit OTel `gen_ai.*` spans for model and tool calls.
- **ACL Pre-Filtering**: Always enforce `allowed_principals` *before* vector/BM25 scoring and RRF fusion. Zero cross-tenant leakage (`acl_leak_rate == 0.0`).
- **Permanent Tests & Evals**: Every bug fix or capability ships with permanent unit/integration tests and, for RAG/agent changes, updated golden cases in `evals/datasets/`. Never weaken thresholds to pass CI.

## 3. Daily Workflow
1. Create an isolated worktree: `bash scripts/worktree.sh create <slug>` (never edit `main` directly).
2. Draft the spec in `specs/active/<slug>.md` with explicit acceptance criteria and eval targets.
3. Update `contracts/` first, then implement inside scoped `services/*`, `apps/*`, or `infra/*`.
4. Verify before pushing:
   - `make verify-changed` (fast changed-scope check)
   - `make verify` (full prune-aware host check)
   - `make verify-docker` (fills missing host toolchains via Docker)
5. Open a PR targeting `main`. Do not bypass `.githooks/` or force-push non-lease.

## 4. Parallel Worktree Isolation
- Run concurrent agents in separate `.worktrees/<slug>` directories created by `scripts/worktree.sh`.
- Assign disjoint file ownership per agent; never let two agents edit the same file concurrently.
- Clean up merged worktrees with `bash scripts/worktree.sh remove <slug>`.

## 5. Required CI Checks (Branch Protection on `main`)
- `governance-contracts-evals`
- `verify-services`
- `verify-apps`
- `verify-infra-containers`

## 6. Map of Scoped Guides
- `contracts/AGENTS.md` — OpenAPI 3.1, CloudEvents 1.0, MCP & A2A rules
- `evals/AGENTS.md` — Offline/live RAG Triad & trajectory gates
- `services/AGENTS.md` — Hexagonal backend & container standards
- `apps/AGENTS.md` — Web, iOS & Android client architecture
- `infra/AGENTS.md` — Dual-compute Terraform, Helm & OIDC rules
- `.github/AGENTS.md` — CI workflows, labels & keyless OIDC
