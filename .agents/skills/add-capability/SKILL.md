---
name: add-capability
description: Add a new MCP tool, A2A skill, CloudEvent type, or REST endpoint across contracts, services, clients, and evals.
---

# Add Capability

Follow this checklist whenever introducing a new API endpoint, event, MCP tool, or A2A agent skill.

## Checklist
1. **MCP Tool Rules**:
   - Name must be outcome-oriented (e.g., `search_knowledge_base`, not `call_api_v2`).
   - Flat `inputSchema.properties` only—no nested objects.
   - Strictly `< 8` parameters (`maxProperties: 7`).
   - Include `version` and deterministic `schema_sha256` hash pin.
2. **CloudEvent Rules**:
   - CloudEvents 1.0 envelope (`specversion: "1.0"`, `id`, `source`, `type`, `time`, `datacontenttype`, `traceparent`, `data`).
   - Versioned type naming (e.g., `<domain>.<entity>.<verb>.v1`).
3. **OpenAPI 3.1 Rules**:
   - Update `contracts/openapi/platform-v1.openapi.json` with `$ref` component schemas.
   - Document `traceparent` header propagation and error responses.
   - Never use `/healthz` (reserved by GKE/GFE); use `/health` and `/ready`.
4. **Update Fixtures & Validator**:
   - Add sample payload under `contracts/fixtures/`.
   - Run `node --test contracts/validate-contracts.test.mjs && node contracts/validate-contracts.mjs`.
5. **Implement in Hexagonal Layers**:
   - Add domain types in `domain/` and interface methods in `ports/`.
   - Implement adapter logic in `adapters/` and expose via `api/`.
   - Add unit tests and update `evals/datasets/agent_trajectories.jsonl` if agent tool selection is affected.
6. **Verify**:
   - Run `bash scripts/verify-all.sh --changed --docker`.
