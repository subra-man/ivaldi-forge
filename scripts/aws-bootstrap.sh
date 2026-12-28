#!/usr/bin/env bash
set -euo pipefail

# Idempotent bootstrap for keyless GitHub Actions OIDC -> AWS IAM Role + ECR repository.
# Usage: bash scripts/aws-bootstrap.sh --repo owner/name --region us-east-1 [--account-id 123456789012] [--role-name ivaldi-gha-deployer]

GITHUB_REPO=""
AWS_REGION="us-east-1"
ROLE_NAME="ivaldi-gha-deployer"
ECR_PREFIX="ivaldi"

while [ $# -gt 0 ]; do
  case "$1" in
    --repo) GITHUB_REPO="${2:-}"; shift 2 ;;
    --region) AWS_REGION="${2:-}"; shift 2 ;;
    --role-name) ROLE_NAME="${2:-}"; shift 2 ;;
    --ecr-prefix) ECR_PREFIX="${2:-}"; shift 2 ;;
    -h|--help)
      echo "Usage: bash scripts/aws-bootstrap.sh --repo <owner/repo> [--region us-east-1] [--role-name ivaldi-gha-deployer] [--ecr-prefix ivaldi]"
      exit 0
      ;;
    *) echo "ERROR: Unknown option: $1" >&2; exit 1 ;;
  esac
done

if [ -z "$GITHUB_REPO" ]; then
  echo "ERROR: --repo <owner/repo> is required" >&2
  exit 1
fi

ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
OIDC_URL="https://token.actions.githubusercontent.com"
OIDC_ARN="arn:aws:iam::${ACCOUNT_ID}:oidc-provider/token.actions.githubusercontent.com"

# 1. Ensure GitHub OIDC provider exists (idempotent)
if ! aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$OIDC_ARN" >/dev/null 2>&1; then
  echo "Creating GitHub OIDC provider in AWS account ${ACCOUNT_ID}..."
  aws iam create-open-id-connect-provider \
    --url "$OIDC_URL" \
    --client-id-list "sts.amazonaws.com" \
    --thumbprint-list "6938fd4d98bab03faadb97b34396831e3780aea1" >/dev/null
else
  echo "GitHub OIDC provider already exists: ${OIDC_ARN}"
fi

# 2. Ensure IAM deployer role exists with scoped trust policy
TRUST_POLICY="$(cat <<EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Federated": "${OIDC_ARN}" },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com" },
        "StringLike": { "token.actions.githubusercontent.com:sub": "repo:${GITHUB_REPO}:ref:refs/heads/main" }
      }
    }
  ]
}
EOF
)"

if ! aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1; then
  echo "Creating IAM role ${ROLE_NAME}..."
  aws iam create-role \
    --role-name "$ROLE_NAME" \
    --assume-role-policy-document "$TRUST_POLICY" >/dev/null
else
  echo "Updating trust policy on existing IAM role ${ROLE_NAME}..."
  aws iam update-assume-role-policy \
    --role-name "$ROLE_NAME" \
    --policy-document "$TRUST_POLICY"
fi

# 3. Ensure ECR repositories exist with keep-5 lifecycle policy
LIFECYCLE_POLICY='{"rules":[{"rulePriority":1,"description":"Keep last 5 images","selection":{"tagStatus":"any","countType":"imageCountMoreThan","countNumber":5},"action":{"type":"expire"}}]}'
for svc in python rust java-quarkus node web; do
  REPO_NAME="${ECR_PREFIX}-${svc}"
  if ! aws ecr describe-repositories --repository-names "$REPO_NAME" --region "$AWS_REGION" >/dev/null 2>&1; then
    echo "Creating ECR repo ${REPO_NAME}..."
    aws ecr create-repository \
      --repository-name "$REPO_NAME" \
      --image-scanning-configuration scanOnPush=true \
      --region "$AWS_REGION" >/dev/null
  else
    echo "ECR repo already exists: ${REPO_NAME}"
  fi
  aws ecr put-lifecycle-policy \
    --repository-name "$REPO_NAME" \
    --lifecycle-policy-text "$LIFECYCLE_POLICY" \
    --region "$AWS_REGION" >/dev/null
done

ROLE_ARN="arn:aws:iam::${ACCOUNT_ID}:role/${ROLE_NAME}"
REGISTRY="${ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"

cat <<EOF

Bootstrap complete. Attach least-privilege ECR/EKS/ECS permissions to ${ROLE_NAME} via Terraform,
then configure GitHub repository variables:

  gh variable set ENABLE_AWS_DEPLOY --repo ${GITHUB_REPO} --body "true"
  gh variable set AWS_REGION --repo ${GITHUB_REPO} --body "${AWS_REGION}"
  gh variable set AWS_DEPLOY_ROLE_ARN --repo ${GITHUB_REPO} --body "${ROLE_ARN}"
  gh variable set AWS_ECR_REGISTRY --repo ${GITHUB_REPO} --body "${REGISTRY}"
EOF
