# ADR 0005: Dual-Compute Multi-Cloud, Unified Helm, and OIDC Canary CD

- **Status**: Accepted
- **Date**: 2026-12-28

## Context
Products start on different runtime substrates: some want low-ops serverless containers (Cloud Run / ECS Fargate), while others need full Kubernetes (GKE Autopilot / EKS). Storing static cloud keys in GitHub Secrets creates unnecessary blast radius.

## Decision
1. Maintain **Terraform parity roots** for AWS (`infra/terraform/aws`) and GCP (`infra/terraform/gcp`) anchored to a shared `infra/terraform/modules/platform_contract` interface.
2. Gate compute and backing resources with explicit boolean flags:
   - AWS: `enable_eks`, `enable_ecs_fargate`, `enable_backing_services`
   - GCP: `enable_gke`, `enable_cloud_run`, `enable_backing_services`
3. Maintain a single cloud-agnostic **Helm umbrella chart** (`infra/helm/platform`) with environment overlays (`values-local.yaml`, `values-aws.yaml`, `values-gcp.yaml`), non-root UID `10001`, `/health`, `/ready`, HPA, PDB, and NetworkPolicy.
4. Authenticate CI/CD exclusively with **keyless GitHub Actions OIDC (AWS) and Workload Identity Federation (GCP)**, bootstrapped by `scripts/aws-bootstrap.sh` and `scripts/gcp-bootstrap.sh`.
5. Use safe **canary promotion**: Cloud Run deploys `--no-traffic --tag candidate` -> `/health` smoke -> `--to-latest`; Helm deploys use `--atomic --wait`.
6. Gate cloud deploys behind `ENABLE_AWS_DEPLOY=true` and `ENABLE_GCP_DEPLOY=true` repository variables so the template stays green out of the box.

## Consequences
- **Positive**: Zero long-lived credentials in GitHub, seamless movement between serverless and Kubernetes, and safe Day-1 template adoption.
- **Negative**: Maintaining parallel AWS and GCP roots requires ongoing parity validation in CI.
