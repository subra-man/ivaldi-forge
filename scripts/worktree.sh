#!/usr/bin/env bash
set -euo pipefail

# Manage isolated git worktrees under .worktrees/<slug> for parallel agentic work.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
WT_ROOT="$ROOT/.worktrees"

CMD="${1:-}"
SLUG="${2:-}"

usage() {
  echo "Usage: bash scripts/worktree.sh <create|list|remove> [slug]"
}

case "$CMD" in
  create)
    if [ -z "$SLUG" ]; then
      echo "ERROR: create requires a <slug>" >&2
      usage
      exit 1
    fi
    if ! echo "$SLUG" | grep -qE '^[a-z0-9][a-z0-9._-]*$'; then
      echo "ERROR: Invalid slug '$SLUG' (use lowercase alphanumeric, hyphen, underscore, or dot)" >&2
      exit 1
    fi
    mkdir -p "$WT_ROOT"
    WT_PATH="$WT_ROOT/$SLUG"
    BRANCH="feat/$SLUG"

    if [ -d "$WT_PATH" ]; then
      echo "ERROR: Worktree already exists at $WT_PATH" >&2
      exit 1
    fi

    BASE_REF="main"
    if git -C "$ROOT" rev-parse --verify origin/main >/dev/null 2>&1; then
      BASE_REF="origin/main"
    fi

    if git -C "$ROOT" show-ref --verify --quiet "refs/heads/$BRANCH"; then
      git -C "$ROOT" worktree add "$WT_PATH" "$BRANCH"
    else
      git -C "$ROOT" worktree add -b "$BRANCH" "$WT_PATH" "$BASE_REF"
    fi

    git -C "$WT_PATH" config core.hooksPath .githooks || true
    echo "Created worktree: $WT_PATH (branch: $BRANCH, base: $BASE_REF)"
    echo "Hooks wired to .githooks."
    ;;

  list)
    git -C "$ROOT" worktree list
    ;;

  remove)
    if [ -z "$SLUG" ]; then
      echo "ERROR: remove requires a <slug>" >&2
      usage
      exit 1
    fi
    WT_PATH="$WT_ROOT/$SLUG"
    if [ ! -d "$WT_PATH" ]; then
      echo "ERROR: Worktree not found at $WT_PATH" >&2
      exit 1
    fi
    git -C "$ROOT" worktree remove "$WT_PATH"
    echo "Removed worktree: $WT_PATH"
    ;;

  *)
    usage
    exit 1
    ;;
esac
