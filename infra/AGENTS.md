# Infrastructure & Multi-Cloud Guidelines (`infra/`)

This directory defines the cloud-agnostic Kubernetes umbrella chart (`infra/helm/platform/`) and parity-preserving Terraform blueprints (`infra/terraform/`) for **Ivaldi Forge**.

## Non-Negotiable Rules

1. **AWS / GCP Parity via `platform_contract`**
   - Both `infra/terraform/aws` and `infra/terraform/gcp` MUST instantiate `../modules/platform_contract` and expose the normalized contract outputs (`project_name`, `environment`, `cloud`, `cluster_endpoint`, `registry_url`, `vector_db_secret_arn_or_id`, `event_bus_id`, `otel_endpoint`, `short_sha`).
   - Any new shared platform capability added to one cloud root must have a corresponding parity resource or explicit feature-flagged stub in the other.

2. **Dual-Compute Feature Flags**
   - AWS root supports independent flags: `enable_eks`, `enable_ecs_fargate`, `enable_backing_services`.
   - GCP root supports independent flags: `enable_gke`, `enable_cloud_run`, `enable_backing_services`.
   - Gate optional resources with `count = var.enable_* ? 1 : 0` and read their outputs safely with `one(...[*].attr)` or `try(...[0].attr, "")` so any combination validates cleanly.

3. **Helm Environment Parity (`values-{local,aws,gcp}.yaml`)**
   - Every workload (`nodeGateway`, `pythonAgent`, `rustGuardrail`, `javaDomain`, `webConsole`) runs as non-root UID `10001` on port `8080`.
   - `values.yaml` holds cloud-neutral defaults. Environment overlays (`values-local.yaml`, `values-aws.yaml`, `values-gcp.yaml`) MUST remain schema-aligned and pass `helm lint` + `helm template`.

4. **Health Probes (Never `/healthz`)**
   - Always configure Kubernetes, ALB, and Cloud Run probes against `GET /health` (liveness/startup) and `GET /ready` (readiness).
   - Never use `/healthz` (reserved by Google Front End on Cloud Run / GKE Ingress).

5. **Short Commit SHA Label Cap**
   - Pass 12-character `SHORT_SHA=${GITHUB_SHA:0:12}` (matching `^[0-9a-f]{7,12}$` or `dev`) for Kubernetes labels, Cloud Run `commit-sha` labels, and immutable OCI image tags so all labels stay well under the 63-character limit.

6. **Keyless Least-Privilege CI/CD Auth**
   - AWS uses GitHub Actions OIDC (`aws_iam_openid_connect_provider` + scoped IAM role bound to `repo:<owner>/<repo>:*`).
   - GCP uses Workload Identity Federation (`google_iam_workload_identity_pool` + OIDC provider bound to `assertion.repository`).
   - Never commit static cloud keys, `.tfstate*`, or filled `.tfvars` files (only `*.tfvars.example`).

## Local Validation (No Cloud Credentials Required)

```bash
# Terraform format + offline validation
docker run --rm -v "$PWD/infra/terraform:/tf" hashicorp/terraform:1.10 fmt -check -recursive /tf
docker run --rm --entrypoint sh -v "$PWD/infra/terraform:/tf" -w /tf/aws hashicorp/terraform:1.10 -c "terraform init -backend=false && terraform validate"
docker run --rm --entrypoint sh -v "$PWD/infra/terraform:/tf" -w /tf/gcp hashicorp/terraform:1.10 -c "terraform init -backend=false && terraform validate"

# Helm lint + template rendering across all overlays
docker run --rm --entrypoint sh -v "$PWD/infra/helm:/apps" -w /apps alpine/helm:3.17 -c \
  "helm lint platform && helm template ivaldi platform -f platform/values-local.yaml > /dev/null && helm template ivaldi platform -f platform/values-aws.yaml > /dev/null && helm template ivaldi platform -f platform/values-gcp.yaml > /dev/null"
```
