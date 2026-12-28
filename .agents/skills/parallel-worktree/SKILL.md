---
name: parallel-worktree
description: Isolate concurrent human or agent tasks using git worktrees under .worktrees/<slug> with hooks pre-wired.
---

# Parallel Worktree

Never run two agents against the same working tree or edit the same file concurrently. Use `.worktrees/<slug>` to isolate branches cleanly.

## Commands
```bash
# Create isolated worktree on branch feat/<slug> off origin/main (or main if no remote fetch)
bash scripts/worktree.sh create <slug>

# List active worktrees
bash scripts/worktree.sh list

# Remove a merged/completed worktree
bash scripts/worktree.sh remove <slug>
```

## Rules
- Assign **disjoint file ownership** per worktree/agent before starting.
- Keep `contracts/` edits coordinated in a single worktree or landed first so sibling branches build against the same schemas.
- `scripts/worktree.sh` automatically configures `core.hooksPath .githooks` inside the worktree.
- Run `make verify-changed` inside each worktree before opening its PR.
- Remove stale worktrees after merge so disk usage stays lean.
