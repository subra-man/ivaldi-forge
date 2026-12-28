# Ivaldi Forge

> **Gungnir precision. Skíðblaðnir portability.**
> A product-agnostic, polyglot monorepo template built for Agentic SDLC, Dual-Plane Hybrid RAG, and Multi-Cloud (AWS + GCP) delivery.

In Norse mythology, the Sons of Ivaldi forged two legendary artifacts: **Gungnir**, a spear crafted to strike with unwavering accuracy, and **Skíðblaðnir**, a great ship capable of carrying every warrior—yet folding down small enough to slip into a pocket.

**Ivaldi Forge** brings both qualities to modern software engineering:
- **Gungnir** — Six-layer agentic governance, contract-first OpenAPI 3.1 / CloudEvents 1.0 / MCP / A2A schemas, AST-parsed pre-tool guardrails, and deterministic RAG Triad + trajectory evaluation gates.
- **Skíðblaðnir** — Start with the full polyglot fleet (Python, Rust, Java/Quarkus, Node, Web, iOS, Android, AWS + GCP Terraform, and unified Helm), then run `scripts/init-project.sh` to fold it down to only the stacks and compute model your new product needs—with CI and verification passing immediately.

---

## Next-Generation Architecture Foundations

Engineered for where autonomous software delivery and distributed AI systems are headed—treating agents as governed runtime systems, retrieval as an access-controlled dual-plane pipeline, and multi-cloud portability as an architectural invariant:

| Pillar | Pattern Implemented | Where It Lives |
|---|---|---|
| **Agentic SDLC Harness** | Compact root `AGENTS.md` + `CLAUDE.md` symlink, scoped `AGENTS.md` files, progressive-disclosure skills, AST shell guardrails, git hooks | `AGENTS.md`, `.agents/`, `.githooks/` |
| **Contract-First Interop** | OpenAPI 3.1.0, CloudEvents 1.0 (with `traceparent`), MCP tools (`< 8` flat params + `schema_sha256` pin), A2A Agent Card | `contracts/` |
| **Dual-Plane Hybrid RAG** | Async ingestion plane (chunking + ACL tags + events) and sync serving plane (pre-scoring ACL filter + Dense/BM25 RRF `k=60` + rerank + citations) | `services/python/`, `services/rust/` |
| **Deterministic Evals in CI** | Offline CI merge gates for RAG Triad, Hybrid RRF `Recall@5`, ACL zero-leakage (`0.0`), and agent trajectory budgets (`EVAL_MODE=live` ready) | `evals/` |
| **Hexagonal Polyglot Core** | Pure `domain/` -> `ports/` -> `adapters/` -> `api/` boundaries across Python 3.12, Rust/Axum, Java 21/Quarkus, and Node 22/TS | `services/` |
| **Native + Web Clients** | React 19/Vite 6 (native `<dialog>` + Nginx), Kotlin/Compose (`:core` JVM headless tests), Swift 6/SwiftUI (`Package.swift` + XcodeGen) | `apps/` |
| **Observability by Default** | W3C `traceparent` across HTTP/SSE/events, OpenTelemetry `gen_ai.*` spans, local Collector + Jaeger + `pgvector` | `docker-compose.yml`, `infra/helm/` |
| **Dual-Compute Multi-Cloud** | Keyless OIDC/WIF CI/CD, AWS (EKS + ECS Fargate), GCP (GKE Autopilot + Cloud Run v2), unified cloud-agnostic Helm chart | `infra/`, `.github/workflows/` |

---

## High-Level Architecture

```mermaid
flowchart LR
  subgraph Clients["Clients (apps/)"]
    Web["Web Console (React 19 + Nginx)"]
    iOS["iOS App (Swift 6 + SwiftUI)"]
    Android["Android App (Kotlin + Compose)"]
  end

  subgraph Edge["Edge & Protocols"]
    NodeGW["Node 22 SSE BFF & MCP Server"]
    Contracts["contracts/ (OpenAPI 3.1, CloudEvents, MCP, A2A)"]
  end

  subgraph Core["Hexagonal Services (services/)"]
    PyAgent["Python Bounded Agent & Hybrid RAG"]
    RustRRF["Rust RRF Ranker & Guardrails"]
    JavaDom["Java 21 Quarkus Domain & Events"]
  end

  subgraph DataObs["Data & Observability"]
    PgVec["PostgreSQL + pgvector"]
    Bus["Event Bus (SQS / Pub/Sub)"]
    OTel["OTel Collector + Jaeger"]
  end

  Web --> NodeGW
  iOS --> NodeGW
  Android --> NodeGW
  NodeGW --> PyAgent
  NodeGW --> RustRRF
  NodeGW --> JavaDom
  PyAgent --> RustRRF
  PyAgent --> PgVec
  JavaDom --> Bus
  Bus --> PyAgent
  NodeGW --> OTel
  PyAgent --> OTel
  RustRRF --> OTel
  JavaDom --> OTel
  Contracts -.-> NodeGW
  Contracts -.-> PyAgent
  Contracts -.-> JavaDom
```

### Dual-Plane Hybrid RAG & Bounded Agent Loop

```mermaid
flowchart TD
  Ingest["POST /v1/rag/ingest"] --> Chunk["Structure-Aware Chunker + ACL Tags"]
  Chunk --> Index["Hybrid Index (Dense + BM25)"]
  Chunk --> Event["CloudEvent: rag.document.ingested.v1"]

  Query["POST /v1/rag/query"] --> ACL["Mandatory Pre-Scoring ACL Filter"]
  ACL --> RRF["Dense + BM25 Reciprocal Rank Fusion (k=60)"]
  RRF --> Rerank["RerankerPort"]
  Rerank --> Cite["Grounded Answer + citations[]"]
  Cite --> Evals["evals/run_evals.py Gates"]
```

---

## Quickstart

### 1. Create a Repository from Template
Click **Use this template** on GitHub (or use `gh repo create <org>/<app> --template subra-man/ivaldi-forge --public --clone`).

### 2. Wire Hooks & Verify Locally
```bash
git config core.hooksPath .githooks
make verify-docker   # Runs host tools and fills missing toolchains via Docker
```

Start local backing services (`pgvector`, OTel Collector, Jaeger):
```bash
docker compose up -d
# Optional: include all 4 backend services + web console
docker compose --profile services up --build
```

---

## Skíðblaðnir Pruning Examples

Fold the template down to the exact slice your project needs. `scripts/init-project.sh` renames project branding, deletes unselected stacks, rewrites root `package.json` workspaces and `docker-compose.yml`, and tunes Terraform compute flags automatically:

```bash
# Example A: Lean GCP Serverless AI app (Web + Python RAG + Cloud Run)
bash scripts/init-project.sh \
  --name acme-oracle \
  --keep apps/web,services/python,infra/terraform/gcp \
  --compute serverless

# Example B: AWS Kubernetes Enterprise platform (Web + Android + Java + Node + EKS)
bash scripts/init-project.sh \
  --name midgard-ops \
  --keep apps/web,apps/android,services/java-quarkus,services/node,infra/terraform/aws \
  --compute k8s

# Example C: Full multi-cloud dual-compute rename only
bash scripts/init-project.sh \
  --name bifrost-core \
  --keep apps/web,apps/ios,apps/android,services/python,services/rust,services/java-quarkus,services/node,infra/terraform/aws,infra/terraform/gcp \
  --compute both
```

Then verify immediately:
```bash
bash scripts/verify-all.sh --docker
```

---

## Multi-Cloud Deployment Overview

Ivaldi Forge ships Terraform parity roots (`infra/terraform/aws`, `infra/terraform/gcp`) backed by a shared `platform_contract` module and a unified Kubernetes umbrella chart (`infra/helm/platform`):

| Capability | AWS (`infra/terraform/aws`) | GCP (`infra/terraform/gcp`) |
|---|---|---|
| **Kubernetes Compute** | EKS (`enable_eks = true`) + Helm `values-aws.yaml` | GKE Autopilot (`enable_gke = true`) + Helm `values-gcp.yaml` |
| **Serverless Compute** | ECS Fargate + ALB `/health` (`enable_ecs_fargate = true`) | Cloud Run v2 canary (`enable_cloud_run = true`) |
| **Backing Services** | RDS PostgreSQL (`pgvector`), SNS/SQS + DLQ, Secrets Manager | Cloud SQL PostgreSQL (`pgvector`), Pub/Sub + DLQ, Secret Manager |
| **Registry & Auth** | ECR + Keyless GitHub OIDC (`scripts/aws-bootstrap.sh`) | Artifact Registry + Keyless WIF (`scripts/gcp-bootstrap.sh`) |
| **CI/CD Gate Flags** | `ENABLE_AWS_DEPLOY=true` | `ENABLE_GCP_DEPLOY=true` |

Both clouds use standard SHA-1 Git commits with 12-character `SHORT_SHA` labels and probe `GET /health` and `GET /ready` (avoiding `/healthz`, which is reserved by Google Front End).

---

## Repository Map

- `AGENTS.md` / `CLAUDE.md` — Root agent constitution (`< 140` lines).
- `.agents/hooks/` — AST-aware pre-tool command guardrail and unit tests.
- `.agents/skills/` — Six progressive-disclosure workflows.
- `.githooks/` — Local `pre-commit` (secret + syntax scan) and `pre-push` (`main` guard).
- `contracts/` — Machine-validated OpenAPI 3.1, CloudEvents 1.0, MCP, and A2A schemas.
- `evals/` — Deterministic offline Hybrid RAG, ACL zero-leakage, and trajectory gates.
- `services/` — Python, Rust/Axum, Java 21/Quarkus, and Node 22/TS Hexagonal blueprints.
- `apps/` — React 19/Vite 6, Android Kotlin/Compose, and iOS Swift 6/SwiftUI clients.
- `infra/` — AWS & GCP Terraform modules + unified cloud-agnostic Helm chart.
- `specs/` — Feature spec template, active workspace, and completed foundation spec.
- `docs/` — Architecture playbooks and ADRs `0001`–`0005`.
- `scripts/` — Prune-aware verification, project initialization, worktree, branch protection, and cloud OIDC bootstrap scripts.

## License
[MIT](LICENSE)
