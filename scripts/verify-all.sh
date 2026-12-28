#!/usr/bin/env bash
set -euo pipefail

# Prune-aware polyglot verification runner for Ivaldi Forge.
# Supports: --changed | --stack <name> | --docker

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT"

MODE="all"
TARGET_STACK=""
USE_DOCKER=0

while [ $# -gt 0 ]; do
  case "$1" in
    --changed)
      MODE="changed"
      shift
      ;;
    --stack)
      MODE="stack"
      TARGET_STACK="${2:-}"
      if [ -z "$TARGET_STACK" ]; then
        echo "ERROR: --stack requires a value" >&2
        exit 1
      fi
      shift 2
      ;;
    --docker)
      USE_DOCKER=1
      shift
      ;;
    -h|--help)
      echo "Usage: bash scripts/verify-all.sh [--changed | --stack <name>] [--docker]"
      echo "Stacks: governance, contracts, evals, python, rust, java, node, web, android, ios, infra, terraform, helm"
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

CHANGED_FILES=""
if [ "$MODE" = "changed" ]; then
  BASE_REF="HEAD"
  if git rev-parse --verify origin/main >/dev/null 2>&1; then
    BASE_REF="$(git merge-base origin/main HEAD 2>/dev/null || echo HEAD)"
  fi
  CHANGED_FILES="$( {
    git diff --name-only "$BASE_REF" 2>/dev/null || true
    git diff --name-only --cached 2>/dev/null || true
    git ls-files --others --exclude-standard 2>/dev/null || true
  } | sort -u )"
  if [ -z "$CHANGED_FILES" ]; then
    echo "No changed files detected — nothing to verify."
    exit 0
  fi
fi

should_run() {
  local stack="$1"
  local prefix="$2"

  if [ "$MODE" = "stack" ]; then
    if [ "$TARGET_STACK" = "$stack" ]; then
      return 0
    fi
    if [ "$TARGET_STACK" = "infra" ] && { [ "$stack" = "terraform" ] || [ "$stack" = "helm" ]; }; then
      return 0
    fi
    return 1
  fi

  if [ "$MODE" = "changed" ]; then
    if echo "$CHANGED_FILES" | grep -qE "^(${prefix})"; then
      return 0
    fi
    # Root governance changes trigger governance check
    if [ "$stack" = "governance" ] && echo "$CHANGED_FILES" | grep -qE '^(AGENTS\.md|Makefile|package\.json|docker-compose\.yml|\.agents/|\.githooks/|scripts/)'; then
      return 0
    fi
    return 1
  fi

  return 0
}

have_cmd() {
  command -v "$1" >/dev/null 2>&1
}

PASS_LIST=""
SKIP_LIST=""
FAIL_LIST=""

record_pass() { PASS_LIST="${PASS_LIST}  - $1\n"; echo "[PASS] $1"; }
record_skip() { SKIP_LIST="${SKIP_LIST}  - $1 ($2)\n"; echo "[SKIP] $1 ($2)"; }
record_fail() { FAIL_LIST="${FAIL_LIST}  - $1\n"; echo "[FAIL] $1" >&2; }

run_step() {
  local name="$1"
  shift
  echo ""
  echo "=== Verifying: $name ==="
  if "$@"; then
    record_pass "$name"
  else
    record_fail "$name"
  fi
}

verify_governance() {
  if [ -f ".agents/hooks/pre-tool-guard.test.mjs" ] && have_cmd node; then
    node --test .agents/hooks/pre-tool-guard.test.mjs
  fi
  if [ -d "scripts" ]; then
    bash -n scripts/*.sh
  fi
  if [ -d ".githooks" ]; then
    bash -n .githooks/*
  fi
}

verify_contracts() {
  node --test contracts/validate-contracts.test.mjs
  node contracts/validate-contracts.mjs
}

verify_evals() {
  python3 -m unittest discover -s evals -p 'test_*.py'
  python3 evals/run_evals.py
}

verify_python() {
  if [ -f "services/python/pyproject.toml" ] && have_cmd uv; then
    (cd services/python && PYTHONPATH=src uv run python -m unittest discover -s tests) || \
      PYTHONPATH=services/python/src python3 -m unittest discover -s services/python/tests
  else
    PYTHONPATH=services/python/src python3 -m unittest discover -s services/python/tests
  fi
}

verify_rust() {
  if have_cmd cargo; then
    (cd services/rust && cargo test)
  elif [ "$USE_DOCKER" -eq 1 ] && have_cmd docker; then
    docker run --rm \
      -v "$ROOT/services/rust:/work" \
      -v ivaldi-cargo-registry:/usr/local/cargo/registry \
      -v ivaldi-rust-target:/work/target \
      -w /work \
      rust:1.85-slim cargo test
  else
    return 2
  fi
}

verify_java() {
  if have_cmd mvn; then
    (cd services/java-quarkus && mvn -B test)
  elif [ "$USE_DOCKER" -eq 1 ] && have_cmd docker; then
    docker run --rm \
      -v "$ROOT/services/java-quarkus:/work" \
      -v ivaldi-m2:/root/.m2 \
      -w /work \
      maven:3.9-eclipse-temurin-21 mvn -B test
  else
    return 2
  fi
}

verify_node() {
  if [ -d "node_modules" ] && have_cmd npm; then
    npm --workspace services/node run typecheck
    npm --workspace services/node run lint
    npm --workspace services/node run build
    npm --workspace services/node run test
  elif have_cmd node; then
    node --experimental-strip-types --test services/node/test/server.test.ts
  else
    return 2
  fi
}

verify_web() {
  if [ -d "node_modules" ] && have_cmd npm; then
    npm --workspace apps/web run typecheck
    npm --workspace apps/web run lint
    npm --workspace apps/web run test
    npm --workspace apps/web run build
  elif [ "$USE_DOCKER" -eq 1 ] && have_cmd docker; then
    docker run --rm \
      -v "$ROOT/apps/web:/work" \
      -w /work \
      node:22-alpine sh -c "npm install --no-audit --no-fund && npm run typecheck && npm run lint && npm run test && npm run build"
  else
    return 2
  fi
}

verify_android() {
  if have_cmd java && java -version >/dev/null 2>&1 && [ -x "apps/android/gradlew" ]; then
    (cd apps/android && ./gradlew :core:test --no-daemon)
  elif have_cmd gradle; then
    (cd apps/android && gradle :core:test --no-daemon)
  elif [ "$USE_DOCKER" -eq 1 ] && have_cmd docker; then
    if [ -x "apps/android/gradlew" ]; then
      docker run --rm \
        -v "$ROOT/apps/android:/work" \
        -v ivaldi-gradle:/root/.gradle \
        -w /work \
        gradle:8.12-jdk21 ./gradlew :core:test --no-daemon
    else
      docker run --rm \
        -v "$ROOT/apps/android:/work" \
        -v ivaldi-gradle:/root/.gradle \
        -w /work \
        gradle:8.12-jdk21 gradle :core:test --no-daemon
    fi
  else
    return 2
  fi
}

verify_ios() {
  if have_cmd swift; then
    (cd apps/ios && swift test)
  else
    return 2
  fi
}

verify_terraform() {
  local ran_any=0
  if have_cmd terraform; then
    terraform fmt -check -recursive infra/terraform
    for cloud in aws gcp; do
      if [ -d "infra/terraform/$cloud" ]; then
        ran_any=1
        (cd "infra/terraform/$cloud" && terraform init -backend=false -input=false >/dev/null && terraform validate)
      fi
    done
  elif [ "$USE_DOCKER" -eq 1 ] && have_cmd docker; then
    docker run --rm \
      -v "$ROOT/infra/terraform:/tf" \
      hashicorp/terraform:1.10 fmt -check -recursive /tf
    for cloud in aws gcp; do
      if [ -d "infra/terraform/$cloud" ]; then
        ran_any=1
        docker run --rm \
          --entrypoint sh \
          -v "$ROOT/infra/terraform:/tf" \
          -v ivaldi-tf-plugins:/root/.terraform.d/plugin-cache \
          -e TF_PLUGIN_CACHE_DIR=/root/.terraform.d/plugin-cache \
          -w "/tf/$cloud" \
          hashicorp/terraform:1.10 -c "terraform init -backend=false -input=false >/dev/null && terraform validate"
      fi
    done
  else
    return 2
  fi
  [ "$ran_any" -eq 1 ] || echo "No cloud Terraform roots present after fmt check."
}

verify_helm() {
  local helm_cmd=""
  if have_cmd helm; then
    helm lint infra/helm/platform
    for values_file in values-local.yaml values-aws.yaml values-gcp.yaml; do
      if [ -f "infra/helm/platform/$values_file" ]; then
        helm template ivaldi infra/helm/platform -f "infra/helm/platform/$values_file" >/dev/null
      fi
    done
  elif [ "$USE_DOCKER" -eq 1 ] && have_cmd docker; then
    docker run --rm \
      --entrypoint sh \
      -v "$ROOT/infra/helm:/apps" \
      -w /apps \
      alpine/helm:3.17 -c '
        helm lint platform &&
        for f in values-local.yaml values-aws.yaml values-gcp.yaml; do
          if [ -f "platform/$f" ]; then
            helm template ivaldi platform -f "platform/$f" >/dev/null
          fi
        done
      '
  else
    return 2
  fi
}

run_optional_tool_step() {
  local name="$1"
  local fn="$2"
  local hint="$3"
  echo ""
  echo "=== Verifying: $name ==="
  set +e
  "$fn"
  local rc=$?
  set -e
  if [ "$rc" -eq 0 ]; then
    record_pass "$name"
  elif [ "$rc" -eq 2 ]; then
    record_skip "$name" "$hint"
  else
    record_fail "$name"
  fi
}

# 1. Governance
if should_run governance '\.agents/|\.githooks/|scripts/'; then
  run_step "governance" verify_governance
fi

# 2. Contracts
if [ -d "contracts" ] && should_run contracts 'contracts/'; then
  run_step "contracts" verify_contracts
elif [ "$MODE" != "stack" ] && [ ! -d "contracts" ]; then
  record_skip "contracts" "pruned"
fi

# 3. Evals
if [ -d "evals" ] && should_run evals 'evals/'; then
  run_step "evals" verify_evals
elif [ "$MODE" != "stack" ] && [ ! -d "evals" ]; then
  record_skip "evals" "pruned"
fi

# 4. Services
if [ -d "services/python" ] && should_run python 'services/python/|contracts/'; then
  run_step "services/python" verify_python
elif [ "$MODE" = "all" ]; then
  record_skip "services/python" "pruned"
fi

if [ -d "services/rust" ] && should_run rust 'services/rust/|contracts/'; then
  run_optional_tool_step "services/rust" verify_rust "cargo missing; pass --docker"
elif [ "$MODE" = "all" ]; then
  record_skip "services/rust" "pruned"
fi

if [ -d "services/java-quarkus" ] && should_run java 'services/java-quarkus/|contracts/'; then
  run_optional_tool_step "services/java-quarkus" verify_java "mvn missing; pass --docker"
elif [ "$MODE" = "all" ]; then
  record_skip "services/java-quarkus" "pruned"
fi

if [ -d "services/node" ] && should_run node 'services/node/|contracts/'; then
  run_optional_tool_step "services/node" verify_node "node missing"
elif [ "$MODE" = "all" ]; then
  record_skip "services/node" "pruned"
fi

# 5. Apps
if [ -d "apps/web" ] && should_run web 'apps/web/|contracts/'; then
  run_optional_tool_step "apps/web" verify_web "node_modules missing; run npm install or pass --docker"
elif [ "$MODE" = "all" ]; then
  record_skip "apps/web" "pruned"
fi

if [ -d "apps/android" ] && should_run android 'apps/android/|contracts/'; then
  run_optional_tool_step "apps/android" verify_android "gradle/java missing; pass --docker"
elif [ "$MODE" = "all" ]; then
  record_skip "apps/android" "pruned"
fi

if [ -d "apps/ios" ] && should_run ios 'apps/ios/|contracts/'; then
  run_optional_tool_step "apps/ios" verify_ios "swift missing on host"
elif [ "$MODE" = "all" ]; then
  record_skip "apps/ios" "pruned"
fi

# 6. Infra
if [ -d "infra/terraform" ] && should_run terraform 'infra/terraform/'; then
  run_optional_tool_step "infra/terraform" verify_terraform "terraform missing; pass --docker"
elif [ "$MODE" = "all" ]; then
  record_skip "infra/terraform" "pruned"
fi

if [ -d "infra/helm/platform" ] && should_run helm 'infra/helm/'; then
  run_optional_tool_step "infra/helm/platform" verify_helm "helm missing; pass --docker"
elif [ "$MODE" = "all" ]; then
  record_skip "infra/helm/platform" "pruned"
fi

echo ""
echo "================ Verification Summary ================"
if [ -n "$PASS_LIST" ]; then
  echo "Passed:"
  printf "%b" "$PASS_LIST"
fi
if [ -n "$SKIP_LIST" ]; then
  echo "Skipped:"
  printf "%b" "$SKIP_LIST"
fi
if [ -n "$FAIL_LIST" ]; then
  echo "Failed:"
  printf "%b" "$FAIL_LIST"
  exit 1
fi
echo "All executed checks passed."
