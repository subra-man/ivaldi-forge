---
name: init-project
description: Fold (prune) the Ivaldi Forge template down to only the stacks, cloud, and compute model a new product needs.
---

# Init Project (Skíðblaðnir Pruning)

Use right after creating a new repository from the Ivaldi Forge template.

## Usage
```bash
bash scripts/init-project.sh \
  --name <project-slug> \
  --keep <csv-paths> \
  --compute <k8s|serverless|both>
```

## What `init-project.sh` Does
1. Validates `<project-slug>` (lowercase alphanumeric + hyphens) and kept paths.
2. Updates branding (`ivaldi-forge` -> `<project-slug>`) in root `package.json`, `README.md`, `AGENTS.md`, and Helm/Terraform defaults where safe.
3. Removes unselected directories under `apps/`, `services/`, and `infra/terraform/{aws,gcp}`.
4. Updates root `package.json` `workspaces` to keep only surviving JS/TS workspaces (`apps/web`, `services/node`).
5. Removes pruned service entries from `docker-compose.yml` so local compose stays clean.
6. Sets Terraform compute flags in surviving roots:
   - `--compute k8s`: enables `enable_eks` / `enable_gke`, disables `enable_ecs_fargate` / `enable_cloud_run`.
   - `--compute serverless`: enables `enable_ecs_fargate` / `enable_cloud_run`, disables `enable_eks` / `enable_gke`.
   - `--compute both`: keeps all compute flags enabled.

## Post-Prune Verification
Always run:
```bash
bash scripts/verify-all.sh --docker
```
For AWS/GCP deployment bootstrap, run `scripts/aws-bootstrap.sh` or `scripts/gcp-bootstrap.sh` and set the printed GitHub repository variables (`ENABLE_AWS_DEPLOY` / `ENABLE_GCP_DEPLOY`).
