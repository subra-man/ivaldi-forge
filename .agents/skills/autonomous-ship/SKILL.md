---
name: autonomous-ship
description: Execute an approved spec end-to-end with self-verification, contract/eval gating, PR creation, and CI status monitoring.
---

# Autonomous Ship

Use when an approved spec exists in `specs/active/` and the agent is authorized to carry the change through PR validation.

## Guardrails
- Never push directly to `main` or use non-lease `--force` / `-f`.
- Never weaken eval thresholds in `evals/run_evals.py` or disable guardrail rules to force green CI.
- Never run `terraform destroy`, `kubectl delete ns`, or `gcloud ... delete`.
- Never read `.env*` (except safe templates), `*.tfstate*`, `*.tfvars` (except `.tfvars.example`), or private keys.

## Execution Loop
1. **Plan Check**: Read `AGENTS.md`, the relevant scoped `AGENTS.md`, and `specs/active/<slug>.md`. Confirm disjoint file ownership.
2. **Contract Validation**: Edit `contracts/` first and pass `node contracts/validate-contracts.mjs`.
3. **Implement**: Make minimal, cohesive edits adhering to Hexagonal boundaries.
4. **Verify**:
   ```bash
   bash scripts/verify-all.sh --changed --docker
   ```
   Fix all failures at root cause—never swallow errors or skip failing tests.
5. **Diff Review**: Run `git status` and `git diff --stat`. Confirm zero accidental secrets, build caches (`target/`, `.gradle/`), or out-of-scope edits.
6. **Commit & PR**: Commit on the feature branch (passing `.githooks/pre-commit`), push (`git push -u origin feat/<slug>`), and create a PR via `gh pr create`.
7. **Monitor CI**: Run `gh pr checks --watch` and verify all 4 required gates pass (`governance-contracts-evals`, `verify-services`, `verify-apps`, `verify-infra-containers`).
