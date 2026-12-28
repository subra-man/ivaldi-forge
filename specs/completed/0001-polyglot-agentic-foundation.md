# Completed Spec 0001: Polyglot Agentic Foundation

- **Slug**: `0001-polyglot-agentic-foundation`
- **Status**: Completed
- **Scope**: Entire Ivaldi Forge template repository

## 1. Goal
Deliver a product-agnostic, polyglot monorepo template combining a six-layer Agentic SDLC harness, machine-validated contracts, deterministic offline Hybrid RAG and trajectory evals, four Hexagonal backend blueprints, three client blueprints, dual-compute AWS/GCP Terraform modules, a unified Helm chart, keyless OIDC/WIF CI/CD, and single-command Skíðblaðnir pruning.

## 2. Delivered Architecture
- **Governance & Guardrails**: Root `AGENTS.md` (`< 140` lines), `CLAUDE.md` symlink, 6 scoped `AGENTS.md` files, 6 progressive-disclosure skills, AST-parsed `.agents/hooks/pre-tool-guard.mjs` + `node:test` suite, `.githooks/pre-commit`, `.githooks/pre-push`.
- **Contracts**: OpenAPI 3.1.0, CloudEvents 1.0, MCP tool schema (`< 8` flat params + `schema_sha256`), A2A Agent Card, valid fixtures, and zero-dependency Node validator + tests.
- **Evals**: Deterministic offline Hybrid Dense + BM25 RRF (`k=60`) with pre-scoring ACL filter, RAG Triad (`context_relevance >= 0.85`, `groundedness >= 0.90`, `answer_relevance >= 0.85`), `Recall@5 >= 0.90`, `acl_leak_rate == 0.0`, and agent trajectory budget gates.
- **Backend Services (`:8080`, `/health`, `/ready`)**: `services/python`, `services/rust`, `services/java-quarkus`, `services/node`.
- **Client Apps**: `apps/web` (React 19 + Vite 6 + Nginx `:8080`), `apps/android` (Kotlin/Compose + headless `:core:test`), `apps/ios` (Swift 6 + `Package.swift` + XcodeGen).
- **Multi-Cloud Infra**: `infra/terraform/modules/platform_contract`, `infra/terraform/aws` (EKS + ECS Fargate), `infra/terraform/gcp` (GKE Autopilot + Cloud Run v2), `infra/helm/platform` (`values-{local,aws,gcp}.yaml`).
- **CI/CD**: `.github/workflows/ci.yml` (4 required aggregate gates: `governance-contracts-evals`, `verify-services`, `verify-apps`, `verify-infra-containers`) and `.github/workflows/deploy.yml` (keyless OIDC/WIF gated by repository variables).

## 3. Verification
All stacks validate through prune-aware `scripts/verify-all.sh --docker`, and downstream pruning via `scripts/init-project.sh` produces a self-contained green repository immediately.
