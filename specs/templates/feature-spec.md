# Feature Spec: <Title>

- **Slug**: `<slug>`
- **Status**: Draft | Active | Completed
- **Owner**: `<handle>`
- **Affected Stacks**: `contracts/`, `evals/`, `services/...`, `apps/...`, `infra/...`

## 1. Problem & Goal
Describe the user or platform problem and the concrete outcome required.

## 2. Non-Goals
Explicitly list what is out of scope to keep PRs focused and minimal.

## 3. Contract Changes (`contracts/` First)
- **OpenAPI 3.1**: New/changed endpoints, status codes, headers (`traceparent`).
- **CloudEvents 1.0**: New/changed event types and payload schema fields.
- **MCP Tool Definitions**: Outcome-oriented name, flat `inputSchema.properties` (`< 8` params), `schema_sha256` pin.
- **A2A Agent Card**: New skills or capabilities.

## 4. Architecture & Boundaries
- `domain/` changes (must remain pure—zero cloud-SDK/HTTP imports).
- `ports/` & `adapters/` changes.
- `api/` or client state reducer changes.

## 5. Security, ACL & Observability
- Tenant/principal enforcement (`allowed_principals` pre-scoring filter).
- Secret handling (confirm zero new hardcoded credentials or `.env` dependencies).
- Telemetry (`traceparent` propagation, OTel `gen_ai.*` spans).

## 6. Acceptance Criteria & Permanent Verification
- [ ] Unit/integration tests added for happy path and edge/error cases.
- [ ] Golden RAG / trajectory eval cases added (if RAG or agent behavior changes).
- [ ] All relevant `scripts/verify-all.sh --changed --docker` checks pass.
- [ ] Zero regression on the 4 required CI status checks.

## 7. Rollout & Rollback Plan
Describe feature flag / canary promotion steps and safe rollback path.
