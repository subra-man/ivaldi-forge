# ADR 0004: Dual-Plane Hybrid RAG and Deterministic CI Evals

- **Status**: Accepted
- **Date**: 2026-12-28

## Context
Dense-only vector search misses exact identifiers (SKUs, error codes, config keys), post-retrieval permission filtering leaks restricted documents, and non-deterministic live LLM tests cause flaky CI or runaway API costs.

## Decision
1. **Dual-Plane RAG**: Separate the async ingestion plane (structure-aware chunking, ACL metadata attachment, index upsert, `rag.document.ingested.v1` CloudEvent) from the sync serving plane.
2. **Mandatory Pre-Scoring ACL Filtering**: Filter `allowed_principals` *before* vector/BM25 scoring and rank fusion.
3. **Hybrid Reciprocal Rank Fusion (`k=60`)**: Combine dense semantic retrieval and sparse BM25 lexical retrieval using RRF, followed by a pluggable `RerankerPort` and grounded `citations[]`.
4. **Deterministic Offline Evals as Hard CI Gates**: `evals/run_evals.py` defaults to `EVAL_MODE=offline` (with pluggable `EVAL_MODE=live` stub) and fails CI on any breach of:
   - RAG Triad: `context_relevance >= 0.85`, `groundedness >= 0.90`, `answer_relevance >= 0.85`
   - Hybrid RRF `Recall@5 >= 0.90`
   - ACL Zero-Leakage: `acl_leak_rate == 0.0`
   - Agent Trajectory: `tool_selection_accuracy == 1.0`, `steps_taken <= max_steps`, token ceiling compliance

## Consequences
- **Positive**: Sub-second, zero-cost, zero-flake PR evaluation gates catching exact-ID regressions and tenant leakage immediately.
- **Negative**: Teams must additionally run scheduled `EVAL_MODE=live` evaluations against real model endpoints as downstream products launch.
