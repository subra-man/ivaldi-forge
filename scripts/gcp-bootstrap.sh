#!/usr/bin/env bash
set -euo pipefail

# Idempotent bootstrap for keyless GitHub Actions Workload Identity Federation (WIF) -> GCP + Artifact Registry.
# Usage: bash scripts/gcp-bootstrap.sh --repo owner/name --project my-gcp-project [--region us-central1]

GITHUB_REPO=""
PROJECT_ID=""
REGION="us-central1"
POOL_ID="github-actions-pool"
PROVIDER_ID="github-oidc"
SA_NAME="ivaldi-gha-deployer"
AR_REPO="ivaldi-platform"

while [ $# -gt 0 ]; do
  case "$1" in
    --repo) GITHUB_REPO="${2:-}"; shift 2 ;;
    --project) PROJECT_ID="${2:-}"; shift 2 ;;
    --region) REGION="${2:-}"; shift 2 ;;
    --ar-repo) AR_REPO="${2:-}"; shift 2 ;;
    -h|--help)
      echo "Usage: bash scripts/gcp-bootstrap.sh --repo <owner/repo> --project <gcp-project-id> [--region us-central1] [--ar-repo ivaldi-platform]"
      exit 0
      ;;
    *) echo "ERROR: Unknown option: $1" >&2; exit 1 ;;
  esac
done

if [ -z "$GITHUB_REPO" ] || [ -z "$PROJECT_ID" ]; then
  echo "ERROR: --repo and --project are required" >&2
  exit 1
fi

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
SA_EMAIL="${SA_NAME}@${PROJECT_ID}.iam.gserviceaccount.com"

# 1. Enable required APIs
gcloud services enable \
  iam.googleapis.com \
  iamcredentials.googleapis.com \
  artifactregistry.googleapis.com \
  run.googleapis.com \
  container.googleapis.com \
  --project "$PROJECT_ID"

# 2. Ensure Artifact Registry repository exists
if ! gcloud artifacts repositories describe "$AR_REPO" --location "$REGION" --project "$PROJECT_ID" >/dev/null 2>&1; then
  echo "Creating Artifact Registry repo ${AR_REPO}..."
  gcloud artifacts repositories create "$AR_REPO" \
    --repository-format=docker \
    --location="$REGION" \
    --project="$PROJECT_ID"
else
  echo "Artifact Registry repo already exists: ${AR_REPO}"
fi

# 3. Ensure Workload Identity Pool & OIDC Provider exist
if ! gcloud iam workload-identity-pools describe "$POOL_ID" --location=global --project="$PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create "$POOL_ID" \
    --location=global \
    --display-name="GitHub Actions Pool" \
    --project="$PROJECT_ID"
fi

if ! gcloud iam workload-identity-pools providers describe "$PROVIDER_ID" \
  --workload-identity-pool="$POOL_ID" --location=global --project="$PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER_ID" \
    --workload-identity-pool="$POOL_ID" \
    --location=global \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository" \
    --attribute-condition="assertion.repository=='${GITHUB_REPO}'" \
    --project="$PROJECT_ID"
fi

# 4. Ensure deployer service account exists & bind WIF principal
if ! gcloud iam service-accounts describe "$SA_EMAIL" --project="$PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NAME" \
    --display-name="GitHub Actions Deployer" \
    --project="$PROJECT_ID"
fi

WIF_PROVIDER="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/providers/${PROVIDER_ID}"
MEMBER="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/attribute.repository/${GITHUB_REPO}"

gcloud iam service-accounts add-iam-policy-binding "$SA_EMAIL" \
  --role="roles/iam.workloadIdentityUser" \
  --member="$MEMBER" \
  --project="$PROJECT_ID" >/dev/null

cat <<EOF

Bootstrap complete. Grant scoped Artifact Registry / Cloud Run / GKE IAM roles via Terraform,
then configure GitHub repository variables:

  gh variable set ENABLE_GCP_DEPLOY --repo ${GITHUB_REPO} --body "true"
  gh variable set GCP_PROJECT_ID --repo ${GITHUB_REPO} --body "${PROJECT_ID}"
  gh variable set GCP_REGION --repo ${GITHUB_REPO} --body "${REGION}"
  gh variable set GCP_WIF_PROVIDER --repo ${GITHUB_REPO} --body "${WIF_PROVIDER}"
  gh variable set GCP_DEPLOY_SA --repo ${GITHUB_REPO} --body "${SA_EMAIL}"
  gh variable set GCP_AR_REPO --repo ${GITHUB_REPO} --body "${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPO}"
EOF
