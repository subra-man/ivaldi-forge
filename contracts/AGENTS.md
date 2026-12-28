# Contracts Rules (`contracts/`)

All cross-service and client-server communication is defined here as **HTTP/JSON wire contracts** — the single source of truth shared across `apps/` and `services/`.

## Standards

1. **OpenAPI 3.1.0 (`contracts/openapi/`)**
   - Keep `openapi: "3.1.0"` and use clean `#/components/schemas/*` `$ref` definitions.
   - Required baseline paths on `platform-v1.openapi.json`:
     - `GET /health` -> `200 {"status":"ok"}` (never use GFE-reserved `/healthz`)
     - `GET /ready` -> `200 {"status":"ready"}`
     - `GET /.well-known/agent.json` -> A2A Agent Card
     - `POST /v1/agent/invoke` -> synchronous bounded agent invocation
     - `POST /v1/agent/stream` -> `text/event-stream` SSE trajectory + answer stream
     - `POST /v1/rag/ingest` -> async ingestion receipt including `allowed_principals`
     - `POST /v1/rag/query` -> ACL-pre-filtered hybrid RRF query returning `citations[]`
   - Propagate W3C `traceparent` (`^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$`) via request and response headers.

2. **CloudEvents 1.0 (`contracts/events/`)**
   - Use JSON Schema Draft 2020-12.
   - Every envelope requires `specversion: "1.0"`, `id`, `source`, `type`, `time` (RFC 3339), `datacontenttype`, `traceparent`, and `data`.
   - Domain event payloads (e.g., `rag.document.ingested.v1`) must include tenant and ACL metadata (`tenant_id`, `allowed_principals`).

3. **MCP Tool Definitions (`contracts/agents/mcp-tool-definition.schema.json`)**
   - Outcome-oriented snake_case names (e.g., `search_knowledge_base`).
   - Clear descriptions (`>= 10` characters).
   - **Flat `inputSchema.properties` only**: primitives (`string`, `number`, `integer`, `boolean`) or arrays of primitives — no nested `object` schemas.
   - **Parameter ceiling**: strictly `< 8` properties (`maxProperties: 7`).
   - **Integrity pin**: `version` (semver) and `schema_sha256` (64-char lowercase hex SHA-256 of canonicalized `inputSchema` JSON: sorted object keys, no extraneous whitespace).

4. **A2A Agent Cards (`contracts/agents/a2a-agent-card.schema.json`)**
   - Required fields: `name`, `description`, `version`, `url`, `capabilities`, `skills`, `authentication`.

5. **Zero-Binary JSON Validation**
   - `contracts/validate-contracts.mjs` uses only Node 22 built-ins (`node:fs`, `node:path`, `node:crypto`, `node:url`) — zero npm dependencies required.
   - Never break an existing field without adding a new versioned contract or ADR under `docs/adr/`.

## Verification

```bash
node --test contracts/validate-contracts.test.mjs
node contracts/validate-contracts.mjs
```
