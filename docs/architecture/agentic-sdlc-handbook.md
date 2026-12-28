# Agentic SDLC Handbook

Ivaldi Forge treats AI coding agents as high-throughput collaborators operating inside deterministic engineering guardrails—never as unchecked committers.

## The Six-Layer Harness

```mermaid
flowchart TD
  L1["Layer 1: Constitution (AGENTS.md + scoped guides)"] --> L2["Layer 2: Skills (.agents/skills/*/SKILL.md)"]
  L2 --> L3["Layer 3: Guardrails (pre-tool-guard + .githooks)"]
  L3 --> L4["Layer 4: Executable Specs (specs/active/)"]
  L4 --> L5["Layer 5: Contracts & Evals (contracts/ + evals/)"]
  L5 --> L6["Layer 6: Prune-Aware CI (verify-all.sh + GitHub Actions)"]
```

### Layer 1 — Concise, Scoped Constitutions
- Keep root `AGENTS.md` strictly `< 140` lines so it always fits comfortably inside agent context windows.
- Symlink `CLAUDE.md -> AGENTS.md` so every major agent runtime reads the exact same source of truth.
- Place domain-specific rules in scoped `AGENTS.md` files (`contracts/`, `evals/`, `services/`, `apps/`, `infra/`, `.github/`) to avoid prompt bloat.

### Layer 2 — Progressive-Disclosure Skills
Agents load procedural workflows only when triggered:
- `spec-to-pr` — End-to-end feature delivery
- `autonomous-ship` — Self-verifying PR execution
- `add-capability` — New MCP tool, A2A skill, CloudEvent, or OpenAPI endpoint
- `run-evals` — Offline/live RAG Triad and trajectory gates
- `init-project` — Skíðblaðnir monorepo pruning
- `parallel-worktree` — Safe concurrent worktrees

### Layer 3 — Deterministic Guardrails
Prompt instructions alone cannot guarantee safety. Ivaldi Forge enforces rules in code:
- **Pre-tool hook** (`.agents/hooks/pre-tool-guard.mjs`): Parses shell AST segments, subshells, `eval`, and wrappers (`sudo`, `env`, `bash -c`) to block pushes to `main`/`master`, non-lease force pushes, destructive cloud/IaC/Kubernetes/Helm commands, dangerous `rm -rf`, and credential/state reads.
- **Local Git hooks** (`.githooks/pre-commit`, `.githooks/pre-push`): Blocks staged secret files, scans added lines for private keys/API tokens, runs `node --check` and `bash -n`, and blocks direct pushes to `refs/heads/main`.

### Layer 4 — Executable Specs
Every non-trivial change starts from `specs/templates/feature-spec.md` in `specs/active/<slug>.md`, detailing contracts, boundaries, ACL/security expectations, and permanent eval/test additions. Upon completion, archive the spec in `specs/completed/`.

### Layer 5 — Contracts & Permanent Evals
- `contracts/` is validated with zero npm dependencies (`node contracts/validate-contracts.mjs`).
- `evals/run_evals.py` fails CI on any regression in RAG Triad scores, Hybrid RRF `Recall@5`, ACL leakage (`> 0.0`), or agent trajectory budgets.

### Layer 6 — Prune-Aware Verification & CI
- Every stack job in `.github/workflows/ci.yml` and `scripts/verify-all.sh` checks directory existence first and skips cleanly when pruned.
- Branch protection requires 4 stable aggregate gates (`governance-contracts-evals`, `verify-services`, `verify-apps`, `verify-infra-containers`).

## Parallel Agent Execution Pattern
1. Spawn each agent inside its own worktree via `bash scripts/worktree.sh create <slug>`.
2. Assign strictly disjoint file paths per agent.
3. Land shared contract changes before sibling services consume them.
4. Run a dedicated read-only verifier agent to audit cross-stack consistency before merging.
