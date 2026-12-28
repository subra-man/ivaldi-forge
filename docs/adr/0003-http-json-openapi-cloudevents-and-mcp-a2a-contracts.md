# ADR 0003: HTTP/JSON, OpenAPI 3.1, CloudEvents 1.0, MCP, and A2A Contracts

- **Status**: Accepted
- **Date**: 2026-12-28

## Context
Polyglot services and AI agents drift quickly when wire formats, tool schemas, and event payloads live only in code comments or language-specific DTOs.

## Decision
Make `contracts/` the single, language-neutral source of truth validated by zero-dependency Node 22 tooling (`contracts/validate-contracts.mjs`):
1. **HTTP/JSON + SSE** described by **OpenAPI 3.1.0** (`contracts/openapi/platform-v1.openapi.json`), including `GET /health`, `GET /ready`, `GET /.well-known/agent.json`, `POST /v1/agent/invoke`, `POST /v1/agent/stream`, `POST /v1/rag/ingest`, and `POST /v1/rag/query`.
2. **Async Events** wrapped in **CloudEvents 1.0** (`contracts/events/`) with mandatory W3C `traceparent` propagation.
3. **MCP Tool Definitions** (`contracts/agents/mcp-tool-definition.schema.json`) enforcing outcome-oriented names, flat `inputSchema.properties`, strictly `< 8` parameters (`maxProperties: 7`), `version`, and a `schema_sha256` hash pin.
4. **A2A Agent Cards** (`contracts/agents/a2a-agent-card.schema.json`) describing agent capabilities, skills, endpoint URLs, and authentication.
5. Reserve **`/health`** and **`/ready`** for probes—never `/healthz`, which is intercepted by Google Front End (GFE) on GKE/Cloud Run.

## Consequences
- **Positive**: Fast, zero-npm-dependency contract gating in CI; predictable agent tool-calling reliability and multi-agent discovery.
- **Negative**: Schema updates must precede code edits, adding one small disciplined step per capability change.
