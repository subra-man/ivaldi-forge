#!/usr/bin/env bash
set -euo pipefail

# Configure GitHub branch protection on main with the 4 required status checks.
# Solo-maintainer friendly: PR required, 0 approvals, admins enforced, no force pushes/deletions.

REPO="${1:-}"
if [ -z "$REPO" ]; then
  REPO="$(gh repo view --json nameWithOwner --jq '.nameWithOwner')"
fi

if [ -z "$REPO" ]; then
  echo "ERROR: Unable to determine GitHub repository. Pass owner/repo explicitly." >&2
  exit 1
fi

echo "Applying branch protection to ${REPO}:main ..."

gh api -X PUT "repos/${REPO}/branches/main/protection" \
  -H "Accept: application/vnd.github+json" \
  --input - <<'EOF'
{
  "required_status_checks": {
    "strict": true,
    "contexts": [
      "governance-contracts-evals",
      "verify-services",
      "verify-apps",
      "verify-infra-containers"
    ]
  },
  "enforce_admins": true,
  "required_pull_request_reviews": {
    "dismiss_stale_reviews": true,
    "require_code_owner_reviews": false,
    "required_approving_review_count": 0
  },
  "restrictions": null,
  "required_conversation_resolution": true,
  "allow_force_pushes": false,
  "allow_deletions": false
}
EOF

echo "Branch protection applied successfully on ${REPO}:main."
