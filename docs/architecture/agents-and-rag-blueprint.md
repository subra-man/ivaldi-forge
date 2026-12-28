# Agents & Dual-Plane Hybrid RAG Blueprint

Ivaldi Forge separates offline knowledge ingestion from latency-sensitive serving, wraps every agent loop with hard execution budgets, and enforces security before ranking.

## Dual-Plane Hybrid RAG Architecture

```mermaid
flowchart LR
  subgraph IngestPlane["Async Ingestion Plane"]
    Src["Source Document + allowed_principals"] --> Chunk["Structure-Aware Chunker"]
    Chunk --> DenseEnc["Dense Concept Index"]
    Chunk --> SparseEnc["Sparse BM25 Index"]
    Chunk --> CE["CloudEvent: rag.document.ingested.v1"]
  end

  subgraph ServePlane["Sync Serving Plane"]
    Q["User Query + Principal"] --> PreACL["Pre-Scoring ACL Filter"]
    PreACL --> DenseQ["Dense Retrieval"]
    PreACL --> SparseQ["BM25 Retrieval"]
    DenseQ --> RRF["Reciprocal Rank Fusion (k=60)"]
    SparseQ --> RRF
    RRF --> Rerank["RerankerPort"]
    Rerank --> Gen["Grounded Answer + citations[]"]
  end

  DenseEnc --> DenseQ
  SparseEnc --> SparseQ
```

### Mandatory Pre-Scoring ACL Filtering
Never filter permissions *after* top-k retrieval: post-filtering leaks unauthorized chunk presence in rankings and causes recall collapse when top-k slots are filled by restricted documents.
- Every indexed chunk stores `allowed_principals[]`.
- Both dense and BM25 candidate queries filter against the caller's `Principal` *before* scoring and RRF fusion.
- CI enforces `acl_leak_rate == 0.0` in `evals/run_evals.py`.

### Why Reciprocal Rank Fusion (`k=60`)
Dense embeddings excel at semantic paraphrases, while sparse BM25 excels at exact identifiers, error codes, SKUs, and acronyms. Combining both lists via RRF:

```text
score(d) = sum(1 / (60 + rank_i(d)))
```

produces robust rankings without fragile score-scale normalization.

## Bounded Agent Runtime & Interop

```mermaid
sequenceDiagram
  participant Client as Web / Mobile Client
  participant GW as Node SSE Gateway
  participant Py as Python Agent Runtime
  participant Rust as Rust Guardrail Engine
  participant OTel as OTel Collector

  Client->>GW: POST /v1/agent/stream (traceparent)
  GW->>Rust: POST /v1/guardrails/evaluate
  Rust-->>GW: Policy verdict + redacted prompt
  GW->>Py: POST /v1/agent/invoke (traceparent)
  Py->>Py: Bounded max_steps loop + MCP tool call
  Py->>OTel: Emit gen_ai.* spans
  Py-->>GW: GroundedAnswer + citations[] + spans
  GW-->>Client: SSE text/event-stream chunks
```

### Tooling & Card Standards
- **MCP Tool Definitions** (`contracts/agents/mcp-tool-definition.schema.json`): Outcome-oriented name, clear description, flat `inputSchema.properties`, strictly `< 8` parameters (`maxProperties: 7`), `version`, and `schema_sha256` hash pin to prevent silent prompt/schema drift.
- **A2A Agent Cards** (`/.well-known/agent.json`): Declares agent capabilities, skills, endpoint URL, and authentication metadata for multi-agent discovery.
- **Observability**: Every request propagates W3C `traceparent` across HTTP, SSE, and CloudEvents, and emits OpenTelemetry `gen_ai.*` attributes (`gen_ai.operation.name`, `gen_ai.request.model`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.tool.name`).

## Deterministic Evaluation Gates
All four gates run offline in CI on every PR (`EVAL_MODE=offline`), with a pluggable `EVAL_MODE=live` hook for scheduled live-model verification:
1. RAG Triad: `context_relevance >= 0.85`, `groundedness >= 0.90`, `answer_relevance >= 0.85`
2. Hybrid RRF `Recall@5 >= 0.90`
3. ACL Zero-Leakage: `acl_leak_rate == 0.0`
4. Agent Trajectory: `tool_selection_accuracy == 1.0`, `steps_taken <= max_steps`, token ceiling compliance
