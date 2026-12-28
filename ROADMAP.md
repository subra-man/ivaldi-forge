# Ivaldi Forge Roadmap

Ivaldi Forge evolves as a product-agnostic polyglot monorepo template. Concrete product features belong in downstream repositories created from this template.

## Completed (v0.1.0 — Foundation)
- [x] Six-layer agentic harness (`AGENTS.md`, `CLAUDE.md` symlink, `.agents/skills/`, `.agents/hooks/`, `.githooks/`).
- [x] Machine-validated `contracts/` (OpenAPI 3.1, CloudEvents 1.0, MCP `< 8` flat params + hash pin, A2A Agent Card).
- [x] Deterministic offline `evals/` harness (Hybrid RRF Recall@5, RAG Triad, ACL zero-leakage, trajectory budgets).
- [x] Four Hexagonal backend blueprints: Python/uv, Rust/Axum, Java/Quarkus, Node/Fastify.
- [x] Three client blueprints: Web (React/Vite/TS), iOS (SwiftUI/SPM), Android (Kotlin/Gradle).
- [x] Dual-compute multi-cloud IaC: AWS (EKS + ECS Fargate), GCP (GKE Autopilot + Cloud Run), unified Helm chart.
- [x] Keyless GitHub OIDC/WIF CI/CD workflows and `scripts/init-project.sh` fold-down pruning engine.

## Next (v0.2.0 — Live Observability & Evals)
- [ ] Pluggable `EVAL_MODE=live` provider adapters (OpenAI, Anthropic, Vertex AI, Bedrock) behind strict budget caps.
- [ ] Real PostgreSQL + `pgvector` + BM25 (`pg_search` / `tsvector`) adapter parity tests against `docker-compose.yml`.
- [ ] OpenTelemetry Collector dashboard presets (Grafana JSON) for `gen_ai.*` token cost, latency, and grounding drift.
- [ ] Contract drift check comparing running OpenAPI endpoints against `contracts/openapi/platform-v1.openapi.json`.

## Future (v0.3.0 — Supply Chain & Progressive Delivery)
- [ ] Sigstore Cosign image signing and SLSA provenance verification in release workflows.
- [ ] Argo Rollouts / Flagger progressive canary templates for EKS and GKE.
- [ ] Automated nightly eval regression issue opener and cost anomaly digest.
- [ ] Optional Terraform remote-state bootstrap modules (S3+DynamoDB / GCS) with KMS encryption defaults.
