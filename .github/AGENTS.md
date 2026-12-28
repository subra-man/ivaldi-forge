# GitHub Governance & CI/CD Rules

Scoped instructions for `.github/` (templates, CODEOWNERS, and Actions workflows).

## 1. Exact Required Status Checks on `main`
Branch protection (`scripts/protect-main.sh`) requires these **exact 4** aggregate job names:
- `governance-contracts-evals`
- `verify-services`
- `verify-apps`
- `verify-infra-containers`

Every aggregate job must run with `if: always()` and treat `skipped` child jobs (from Skíðblaðnir pruning) as passing, failing only on `failure` or `cancelled`.

## 2. Standard SHA-1 Checkout
- Always use `actions/checkout@v4`. This repository uses standard SHA-1 Git—never add custom SHA-256 checkout workarounds.

## 3. Short-SHA Labels (12 Characters)
- Always truncate `GITHUB_SHA` to 12 characters (`SHORT_SHA=${GITHUB_SHA:0:12}`) when tagging Kubernetes labels, Cloud Run labels, or container images to stay well under the 63-character label value limit.

## 4. Health Probes (Never `/healthz`)
- Probe `GET /health` (`200 {"status":"ok"}`) and `GET /ready` (`200 {"status":"ready"}`).
- Never use `/healthz`—it is reserved by Google Front End (GFE) on GKE and Cloud Run.

## 5. Keyless OIDC / WIF Only
- Never store static AWS access keys or GCP service-account JSON keys in GitHub Secrets.
- Use `aws-actions/configure-aws-credentials@v4` (AWS OIDC) and `google-github-actions/auth@v2` (GCP WIF), gated behind `vars.ENABLE_AWS_DEPLOY == 'true'` and `vars.ENABLE_GCP_DEPLOY == 'true'`.
- Keep top-level workflow permissions minimal (`permissions: { contents: read }`).
