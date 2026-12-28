## Summary
<!-- Briefly describe what changed and why. Link the active spec (e.g., specs/active/<slug>.md). -->

## Spec & Affected Stacks
- **Spec**: `specs/active/<slug>.md` (or `N/A`)
- **Stacks touched**:
  - [ ] `contracts/`
  - [ ] `evals/`
  - [ ] `services/` (`python` / `rust` / `java-quarkus` / `node`)
  - [ ] `apps/` (`web` / `android` / `ios`)
  - [ ] `infra/` (`terraform/aws` / `terraform/gcp` / `helm/platform`)
  - [ ] Governance / docs / scripts

## Architecture & Security Checklist
- [ ] `contracts/` updated *before* implementation (if API, event, MCP `< 8` flat params, or A2A changed).
- [ ] Hexagonal boundaries preserved (`domain/` has zero cloud-SDK or HTTP imports).
- [ ] W3C `traceparent` propagated and OTel `gen_ai.*` spans emitted where applicable.
- [ ] `allowed_principals` pre-scoring ACL filter preserved (`acl_leak_rate == 0.0`).
- [ ] Health endpoints remain `/health` and `/ready` (no `/healthz`).
- [ ] No secrets, `.env*` (except safe templates), `*.tfstate*`, or `*.tfvars` staged.

## Permanent Verification
- [ ] Unit/integration tests added or updated.
- [ ] Golden RAG / trajectory eval cases added (if RAG or agent behavior changed); thresholds unchanged.
- [ ] Ran `bash scripts/verify-all.sh --changed --docker` locally.

## Required CI Gates
- `governance-contracts-evals`
- `verify-services`
- `verify-apps`
- `verify-infra-containers`
