#!/usr/bin/env bash
set -euo pipefail

# Skíðblaðnir folding/pruning script for Ivaldi Forge.
# Usage:
#   bash scripts/init-project.sh --name <slug> --keep <csv-paths> [--compute k8s|serverless|both]

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

NAME=""
KEEP=""
COMPUTE="both"

while [ $# -gt 0 ]; do
  case "$1" in
    --name)
      NAME="${2:-}"
      shift 2
      ;;
    --keep)
      KEEP="${2:-}"
      shift 2
      ;;
    --compute)
      COMPUTE="${2:-}"
      shift 2
      ;;
    -h|--help)
      echo "Usage: bash scripts/init-project.sh --name <slug> --keep <csv-paths> [--compute k8s|serverless|both]"
      echo "Prunable stacks: apps/web, apps/ios, apps/android, services/python, services/rust, services/java-quarkus, services/node, infra/terraform/aws, infra/terraform/gcp"
      exit 0
      ;;
    *)
      echo "ERROR: Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [ -z "$NAME" ]; then
  echo "ERROR: --name <slug> is required" >&2
  exit 1
fi

if ! echo "$NAME" | grep -qE '^[a-z][a-z0-9-]*$'; then
  echo "ERROR: --name must be lowercase alphanumeric with hyphens, starting with a letter (got: $NAME)" >&2
  exit 1
fi

if [ -z "$KEEP" ]; then
  echo "ERROR: --keep <csv-paths> is required" >&2
  exit 1
fi

case "$COMPUTE" in
  k8s|serverless|both)
    ;;
  *)
    echo "ERROR: --compute must be one of: k8s, serverless, both (got: $COMPUTE)" >&2
    exit 1
    ;;
esac

if ! command -v python3 >/dev/null 2>&1; then
  echo "ERROR: python3 is required to run init-project.sh" >&2
  exit 1
fi

python3 - "$ROOT" "$NAME" "$KEEP" "$COMPUTE" <<'PYEOF'
import json
import os
import re
import shutil
import sys

root, name, keep_csv, compute = sys.argv[1:5]
keep_set = {p.strip().strip("/") for p in keep_csv.split(",") if p.strip()}

prunable_stacks = [
    "apps/web",
    "apps/ios",
    "apps/android",
    "services/python",
    "services/rust",
    "services/java-quarkus",
    "services/node",
    "infra/terraform/aws",
    "infra/terraform/gcp",
]

unknown = sorted(p for p in keep_set if p not in prunable_stacks)
if unknown:
    sys.stderr.write(f"ERROR: Unknown stack path(s) in --keep: {', '.join(unknown)}\n")
    sys.exit(1)

removed = []
for stack in prunable_stacks:
    target = os.path.join(root, stack)
    if stack not in keep_set and os.path.exists(target):
        shutil.rmtree(target)
        removed.append(stack)

print(f"Project name : {name}")
print(f"Compute mode : {compute}")
print(f"Kept stacks  : {', '.join(sorted(keep_set))}")
print(f"Removed      : {', '.join(removed) if removed else '(none)'}")

# Remove Helm chart if neither cloud nor k8s compute is kept
keep_aws = "infra/terraform/aws" in keep_set
keep_gcp = "infra/terraform/gcp" in keep_set
helm_dir = os.path.join(root, "infra", "helm")
if compute == "serverless" and os.path.isdir(helm_dir):
    print("Note: Compute mode is 'serverless'; keeping infra/helm/platform intact for optional local/future K8s portability.")

# 1. Update root package.json (name, description, workspaces)
pkg_path = os.path.join(root, "package.json")
if os.path.isfile(pkg_path):
    with open(pkg_path, "r", encoding="utf-8") as f:
        pkg = json.load(f)
    pkg["name"] = name
    if "description" in pkg and isinstance(pkg["description"], str):
        pkg["description"] = pkg["description"].replace("Ivaldi Forge", name)
    ws = []
    for candidate in ("apps/web", "services/node"):
        if candidate in keep_set and os.path.isdir(os.path.join(root, candidate)):
            ws.append(candidate)
    pkg["workspaces"] = ws
    with open(pkg_path, "w", encoding="utf-8") as f:
        json.dump(pkg, f, indent=2)
        f.write("\n")

# 2. Update branding in root markdown docs (leave ADRs/history untouched)
for doc in ("README.md", "AGENTS.md"):
    doc_path = os.path.join(root, doc)
    if os.path.isfile(doc_path):
        with open(doc_path, "r", encoding="utf-8") as f:
            text = f.read()
        text = text.replace("Ivaldi Forge", name).replace("ivaldi-forge", name)
        with open(doc_path, "w", encoding="utf-8") as f:
            f.write(text)

# 3. Adjust Terraform compute feature flag defaults in surviving cloud roots
def set_tf_bool_default(tf_vars_path: str, var_name: str, value: bool) -> None:
    if not os.path.isfile(tf_vars_path):
        return
    with open(tf_vars_path, "r", encoding="utf-8") as f:
        content = f.read()
    bool_str = "true" if value else "false"
    pattern = re.compile(
        rf'(variable\s+"{re.escape(var_name)}"\s*\{{[^}}]*?\bdefault\s*=\s*)(true|false)',
        re.DOTALL,
    )
    new_content, count = pattern.subn(rf"\g<1>{bool_str}", content, count=1)
    if count == 1:
        with open(tf_vars_path, "w", encoding="utf-8") as f:
            f.write(new_content)
        print(f"Updated {os.path.relpath(tf_vars_path, root)}: {var_name} default = {bool_str}")

k8s_on = compute in ("k8s", "both")
sl_on = compute in ("serverless", "both")

if keep_aws:
    aws_vars = os.path.join(root, "infra", "terraform", "aws", "variables.tf")
    set_tf_bool_default(aws_vars, "enable_eks", k8s_on)
    set_tf_bool_default(aws_vars, "enable_ecs_fargate", sl_on)
    # Remove unselected values-aws.yaml? Keep Helm values clean.
if keep_gcp:
    gcp_vars = os.path.join(root, "infra", "terraform", "gcp", "variables.tf")
    set_tf_bool_default(gcp_vars, "enable_gke", k8s_on)
    set_tf_bool_default(gcp_vars, "enable_cloud_run", sl_on)

# 4. Clean pruned service blocks and depends_on refs in docker-compose.yml
compose_path = os.path.join(root, "docker-compose.yml")
if os.path.isfile(compose_path):
    stack_to_compose_service = {
        "services/python": "service-python",
        "services/rust": "service-rust",
        "services/java-quarkus": "service-java-quarkus",
        "services/node": "service-node",
        "apps/web": "app-web",
    }
    pruned_compose = {
        svc_name for stack, svc_name in stack_to_compose_service.items() if stack not in keep_set
    }
    if pruned_compose:
        with open(compose_path, "r", encoding="utf-8") as f:
            lines = f.readlines()

        out = []
        in_services = False
        skip_service = False
        in_depends = False

        for line in lines:
            stripped = line.rstrip("\n")
            # Top-level section transition
            if stripped and not stripped.startswith(" ") and not stripped.startswith("#"):
                in_services = stripped == "services:"
                skip_service = False
                in_depends = False
                out.append(line)
                continue

            if in_services:
                m_svc = re.match(r"^  ([A-Za-z0-9_-]+):\s*$", stripped)
                if m_svc:
                    svc_name = m_svc.group(1)
                    skip_service = svc_name in pruned_compose
                    in_depends = False
                    if not skip_service:
                        out.append(line)
                    continue

                if skip_service:
                    continue

                if re.match(r"^    depends_on:\s*$", stripped):
                    in_depends = True
                    out.append(line)
                    continue

                if in_depends:
                    m_dep = re.match(r"^      -\s+([A-Za-z0-9_-]+)\s*$", stripped)
                    if m_dep:
                        if m_dep.group(1) in pruned_compose:
                            continue
                        out.append(line)
                        continue
                    in_depends = False

            out.append(line)

        # Clean up any empty depends_on: blocks left behind
        cleaned = []
        i = 0
        while i < len(out):
            if re.match(r"^    depends_on:\s*$", out[i]):
                j = i + 1
                if j >= len(out) or not out[j].startswith("      - "):
                    i += 1
                    continue
            cleaned.append(out[i])
            i += 1

        with open(compose_path, "w", encoding="utf-8") as f:
            f.writelines(cleaned)
        print(f"Updated docker-compose.yml (removed: {', '.join(sorted(pruned_compose))})")

print("Initialization complete. Next step: bash scripts/verify-all.sh --docker")
PYEOF
