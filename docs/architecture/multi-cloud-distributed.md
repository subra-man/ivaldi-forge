# Multi-Cloud Distributed Architecture

Ivaldi Forge supports both **Kubernetes** (EKS / GKE Autopilot) and **Managed Serverless** (ECS Fargate / Cloud Run v2) across AWS and GCP behind a single normalized Terraform contract and a unified Helm umbrella chart.

## Topology Overview

```mermaid
flowchart TB
  GHA["GitHub Actions (Keyless OIDC / WIF)"] --> AWSAuth["AWS IAM Deployer Role"]
  GHA --> GCPAuth["GCP Service Account via WIF"]

  subgraph AWS["AWS Cloud (infra/terraform/aws)"]
    ECR["ECR (keep last 5)"]
    EKS["EKS + Helm (values-aws.yaml)"]
    ECS["ECS Fargate + ALB (/health)"]
    RDS["RDS PostgreSQL (pgvector) + SQS/DLQ"]
  end

  subgraph GCP["GCP Cloud (infra/terraform/gcp)"]
    AR["Artifact Registry"]
    GKE["GKE Autopilot + Helm (values-gcp.yaml)"]
    CRun["Cloud Run v2 (canary tags)"]
    CSQL["Cloud SQL (pgvector) + Pub/Sub/DLQ"]
  end

  AWSAuth --> ECR
  ECR --> EKS
  ECR --> ECS
  EKS --> RDS
  ECS --> RDS

  GCPAuth --> AR
  AR --> GKE
  AR --> CRun
  GKE --> CSQL
  CRun --> CSQL
```

## Shared Terraform Platform Contract
Both `infra/terraform/aws` and `infra/terraform/gcp` consume `infra/terraform/modules/platform_contract`, guaranteeing identical output semantics:
- `project_name`, `environment`, `cloud`, `short_sha`
- `cluster_endpoint`, `registry_url`
- `vector_db_secret_arn_or_id`, `event_bus_id`, `otel_endpoint`

Feature flags let teams toggle compute layers independently (or via `scripts/init-project.sh --compute k8s|serverless|both`):
- AWS: `enable_eks`, `enable_ecs_fargate`, `enable_backing_services`
- GCP: `enable_gke`, `enable_cloud_run`, `enable_backing_services`

## Unified Helm Chart (`infra/helm/platform`)
One chart deploys every service and the web console across local Kind/Minikube, EKS, and GKE:
- `values.yaml` — Cloud-neutral defaults, non-root UID `10001`, port `8080`, `/health` liveness, `/ready` readiness, HPA, PDB, NetworkPolicy.
- `values-local.yaml` — Local cluster overrides.
- `values-aws.yaml` — ECR image placeholders, IRSA / Pod Identity annotations, ALB Ingress class.
- `values-gcp.yaml` — Artifact Registry placeholders, GKE Workload Identity annotations, GKE Ingress class.

## Operational Conventions
1. **Standard SHA-1 Short SHAs**: Tag container images and Kubernetes/Cloud Run labels with `SHORT_SHA=${GITHUB_SHA:0:12}` to stay well under the 63-character label limit.
2. **Health Probes**: Always expose `GET /health` (`200 {"status":"ok"}`) and `GET /ready` (`200 {"status":"ready"}`) on port `8080`. Never use `/healthz` (reserved by GKE / Google Front End).
3. **Keyless Auth Only**: No long-lived AWS access keys or GCP service-account JSON keys in GitHub Secrets. Use `scripts/aws-bootstrap.sh` and `scripts/gcp-bootstrap.sh` to wire OIDC/WIF.
4. **Canary Promotion**:
   - Cloud Run v2 deploys with `--no-traffic --tag candidate`, runs `/health` smoke check, then promotes `--to-latest`.
   - Kubernetes deploys use `helm upgrade --install --atomic --wait` for automatic rollback on failed readiness probes.
5. **Opt-In Cloud Deploys**: `.github/workflows/deploy.yml` gates AWS and GCP jobs behind `ENABLE_AWS_DEPLOY=true` and `ENABLE_GCP_DEPLOY=true` so the template stays green on Day 1 without cloud credentials.
