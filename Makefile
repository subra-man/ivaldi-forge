.DEFAULT_GOAL := help
SHELL := /usr/bin/env bash

.PHONY: help setup verify verify-changed verify-docker contracts eval lint test build infra-check prune worktree

help: ## Show available targets
	@awk 'BEGIN {FS = ":.*##"} /^[a-zA-Z_-]+:.*##/ {printf "  %-16s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

setup: ## Configure git hooks and install available toolchains
	git config core.hooksPath .githooks || true
	@if command -v mise >/dev/null 2>&1; then mise install; else echo "mise not found; using host tools or Docker (--docker)"; fi
	@if [ -f package.json ] && command -v npm >/dev/null 2>&1; then npm install --no-audit --no-fund; fi

verify: ## Run full prune-aware verification using host tools
	bash scripts/verify-all.sh

verify-changed: ## Run verification only for changed stacks
	bash scripts/verify-all.sh --changed

verify-docker: ## Run full prune-aware verification, falling back to Docker for missing tools
	bash scripts/verify-all.sh --docker

contracts: ## Validate OpenAPI 3.1, CloudEvents 1.0, MCP, and A2A contracts
	@if [ -d contracts ]; then \
		node --test contracts/validate-contracts.test.mjs && node contracts/validate-contracts.mjs; \
	else \
		echo "contracts/ not present — skipping"; \
	fi

eval: ## Run deterministic offline RAG Triad, RRF, ACL, and trajectory evals
	@if [ -d evals ]; then \
		python3 -m unittest discover -s evals -p 'test_*.py' && python3 evals/run_evals.py; \
	else \
		echo "evals/ not present — skipping"; \
	fi

lint: ## Lint present guardrails, scripts, and JS/TS workspaces
	node --test .agents/hooks/pre-tool-guard.test.mjs
	bash -n scripts/*.sh .githooks/*
	@if [ -d services/node ] && [ -d node_modules ]; then npm --workspace services/node run lint; fi
	@if [ -d apps/web ] && [ -d node_modules ]; then npm --workspace apps/web run lint; fi

test: ## Run unit tests across all present stacks
	bash scripts/verify-all.sh --docker

build: ## Build present workspaces and verify Docker builds
	@if [ -d services/node ] && [ -d node_modules ]; then npm --workspace services/node run build; fi
	@if [ -d apps/web ] && [ -d node_modules ]; then npm --workspace apps/web run build; fi

infra-check: ## Validate Terraform (AWS/GCP) and Helm chart via host or Docker
	bash scripts/verify-all.sh --stack infra --docker

prune: ## Fold the monorepo to selected stacks: make prune NAME=my-app KEEP=apps/web,services/python,infra/terraform/gcp COMPUTE=serverless
	@if [ -z "$(NAME)" ] || [ -z "$(KEEP)" ]; then \
		echo "Usage: make prune NAME=<slug> KEEP=<csv-paths> [COMPUTE=k8s|serverless|both]"; \
		exit 1; \
	fi
	bash scripts/init-project.sh --name "$(NAME)" --keep "$(KEEP)" --compute "$${COMPUTE:-both}"

worktree: ## Manage isolated parallel worktrees: make worktree CMD=create SLUG=my-feature
	@if [ -z "$(CMD)" ]; then \
		echo "Usage: make worktree CMD=<create|list|remove> [SLUG=<slug>]"; \
		exit 1; \
	fi
	bash scripts/worktree.sh "$(CMD)" "$(SLUG)"
