# Service Engineering Rules (`services/`)

All reference services under `services/` implement **Hexagonal Architecture (Ports & Adapters)** as stateless, product-feature agnostic OCI containers.

## 1. Architectural Boundaries (Strict)

Dependency flow is strictly inward:

```text
api/  --->  adapters/  --->  ports/  --->  domain/
```

- **`domain/`**: Pure business entities, value objects, and invariants.
  - **ZERO** cloud-SDK imports (no `boto3`, `google-cloud-*`, `azure-*`, AWS/GCP/Azure Java/JS/Rust SDKs).
  - **ZERO** HTTP framework, ORM, or message-broker imports.
  - All state transitions must be deterministic and unit-testable without network or disk I/O.
- **`ports/`**: Abstract interfaces/protocols (`Protocol`/`ABC` in Python, `trait` in Rust, interfaces in TS/Java) defining outbound and inbound contracts (e.g., model gateway, hybrid index, reranker, MCP tool registry, checkpoint store, event publisher).
- **`adapters/`**: Concrete implementations of `ports/` (in-memory fakes for local/CI verification, cloud/external adapters in production). Adapters never leak vendor-specific types back into `domain/`.
- **`api/`**: Thin transport layer (HTTP handlers, request/response validation, header propagation, graceful shutdown). Delegates business orchestration to application services/pipelines.

## 2. Observability & Tracing Conventions

- **W3C Trace Context**:
  - Every HTTP entrypoint must read the incoming `traceparent` header (`00-<32-hex-trace-id>-<16-hex-span-id>-<2-hex-flags>`).
  - If absent or malformed, generate a valid W3C `traceparent` header (sampled flag `01`).
  - Echo the active `traceparent` on every HTTP response and attach it to every emitted CloudEvent envelope.
- **OpenTelemetry `gen_ai.*` Semantic Conventions**:
  - Every LLM or agent tool execution span must emit standard attributes:
    - `gen_ai.operation.name` (e.g., `chat`, `execute_tool`)
    - `gen_ai.request.model`
    - `gen_ai.usage.input_tokens`
    - `gen_ai.usage.output_tokens`
    - `gen_ai.tool.name` (for tool-execution spans)

## 3. Container & Runtime Contract

- **Stateless OCI images**: Multi-stage builds with minimal runtime base images (`python:3.12-slim`, `debian:bookworm-slim`, distroless, etc.). No mutable local state required at runtime.
- **Non-root execution**: Run as an unprivileged UID (standard: `10001`).
- **Port**: Listen on `0.0.0.0:$PORT` with default `8080`.
- **Health & Readiness**:
  - `GET /health` -> HTTP `200` with JSON body `{"status":"ok"}`
  - `GET /ready` -> HTTP `200` with JSON body `{"status":"ready"}`
- **Graceful Shutdown**: Handle `SIGTERM` (and `SIGINT`) cleanly, draining in-flight requests before exit.

## 4. Event Envelope Contract (CloudEvents 1.0)

Asynchronous domain events MUST conform to CloudEvents 1.0 JSON structure with required attributes:

- `specversion`: `"1.0"`
- `id`: unique event identifier (UUID)
- `source`: URI identifying the emitting service (e.g., `"/services/python"`)
- `type`: versioned reverse-DNS or domain-scoped event name (e.g., `"rag.document.ingested.v1"`)
- `time`: RFC 3339 UTC timestamp
- `datacontenttype`: `"application/json"`
- `traceparent`: W3C trace context extension attribute
- `data`: event payload object

## 5. Security & RAG / Agent Invariants

- **Pre-scoring ACL Filtering**: Authorization filters (`allowed_principals`) MUST be applied **before** vector similarity scoring, lexical ranking, RRF fusion, reranking, or prompt assembly. Zero unauthorized chunk leakage.
- **Hybrid Retrieval**: Combine dense and sparse (BM25) rankings with Reciprocal Rank Fusion (`k=60`) and return citations referencing the retrieved chunk IDs.
- **Bounded Agent Execution**: Agent loops MUST enforce an explicit `max_steps` ceiling, validate MCP tool schemas (flat parameter objects with `< 8` parameters), and persist checkpoints across steps.
- **Guardrails**: Enforce token ceilings, detect prompt-injection patterns, and redact credentials/secrets before outbound model calls or responses.
