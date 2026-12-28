"""Deterministic in-memory adapters for local execution, tests, and container smoke runs."""

from __future__ import annotations

import copy
import math
import re
from collections import Counter
from typing import Any, Dict, List, Optional, Sequence

from ivaldi_py.domain.models import (
    CloudEvent,
    DocumentChunk,
    Principal,
    RetrievalCandidate,
)
from ivaldi_py.ports.interfaces import MAX_MCP_TOOL_PARAMS, ToolDefinition

TOKEN_RE = re.compile(r"[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*")
HAS_DIGIT_RE = re.compile(r"\d")

# Lightweight semantic concept clusters used by the deterministic dense scorer.
CONCEPT_CLUSTERS: Dict[str, Sequence[str]] = {
    "performance": ("latency", "fast", "speed", "throughput", "slow", "response", "p99", "timeout"),
    "security": ("auth", "acl", "security", "access", "identity", "permission", "policy", "token", "secret"),
    "deployment": ("deploy", "release", "rollout", "canary", "blue", "green", "container", "oci", "helm"),
    "storage": ("storage", "database", "index", "vector", "bm25", "chunk", "cache", "checkpoint", "store"),
    "observability": ("trace", "traceparent", "span", "otel", "metric", "log", "telemetry", "monitor", "health"),
    "incident": ("error", "outage", "incident", "failure", "fault", "retry", "alert", "runbook", "debug"),
    "cost": ("cost", "budget", "quota", "billing", "savings", "spend", "tier"),
    "agent": ("agent", "tool", "mcp", "loop", "step", "plan", "workflow", "reasoning"),
}

_TOKEN_TO_CONCEPT: Dict[str, str] = {}
for _concept, _terms in CONCEPT_CLUSTERS.items():
    _TOKEN_TO_CONCEPT[_concept] = _concept
    for _term in _terms:
        _TOKEN_TO_CONCEPT[_term] = _concept

_SUPPORTED_JSON_TYPES = {
    "string": str,
    "integer": int,
    "number": (int, float),
    "boolean": bool,
}


def tokenize(text: str) -> List[str]:
    """Lowercase tokenizer that preserves hyphenated identifiers (e.g. err-4017)."""
    return [match.group(0).lower() for match in TOKEN_RE.finditer(text)]


def _concept_vector(tokens: Sequence[str]) -> Dict[str, float]:
    """Project natural-language tokens into a dense concept vector.

    Tokens containing digits (exact identifiers such as ERR-4017 or DOC-9942)
    are intentionally excluded so dense scoring models topical similarity
    while sparse BM25 captures exact identifier matches.
    """
    counts: Counter[str] = Counter()
    for token in tokens:
        if HAS_DIGIT_RE.search(token):
            continue
        concept = _TOKEN_TO_CONCEPT.get(token)
        if concept is not None:
            counts[concept] += 1.0
        elif len(token) >= 4:
            counts[f"stem:{token[:4]}"] += 0.35
    return dict(counts)


def _cosine_similarity(vec_a: Dict[str, float], vec_b: Dict[str, float]) -> float:
    if not vec_a or not vec_b:
        return 0.0
    common = set(vec_a).intersection(vec_b)
    if not common:
        return 0.0
    dot = sum(vec_a[k] * vec_b[k] for k in common)
    norm_a = math.sqrt(sum(v * v for v in vec_a.values()))
    norm_b = math.sqrt(sum(v * v for v in vec_b.values()))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


class InMemoryHybridIndex:
    """In-memory dual dense + BM25 index with strict pre-scoring ACL filtering."""

    def __init__(self, k1: float = 1.5, b: float = 0.75) -> None:
        self._chunks: Dict[str, DocumentChunk] = {}
        self._k1 = k1
        self._b = b

    def upsert(self, chunks: Sequence[DocumentChunk]) -> int:
        for chunk in chunks:
            self._chunks[chunk.chunk_id] = chunk
        return len(chunks)

    def _authorized_chunks(self, principal: Principal) -> List[DocumentChunk]:
        # Mandatory pre-scoring ACL filter: unauthorized chunks never enter scoring or IDF stats.
        return [
            chunk
            for chunk in self._chunks.values()
            if chunk.is_accessible_by(principal)
        ]

    def search_dense(
        self,
        query: str,
        principal: Principal,
        top_k: int = 10,
    ) -> List[RetrievalCandidate]:
        authorized = self._authorized_chunks(principal)
        if not authorized:
            return []
        query_vec = _concept_vector(tokenize(query))
        scored: List[RetrievalCandidate] = []
        for chunk in authorized:
            chunk_vec = _concept_vector(tokenize(f"{chunk.heading} {chunk.text}"))
            score = _cosine_similarity(query_vec, chunk_vec)
            if score > 0.0:
                scored.append(
                    RetrievalCandidate(
                        chunk=chunk,
                        score=score,
                        dense_score=score,
                    )
                )
        scored.sort(key=lambda c: (-c.dense_score, c.chunk.chunk_id))
        return [
            RetrievalCandidate(
                chunk=cand.chunk,
                score=cand.dense_score,
                dense_score=cand.dense_score,
                dense_rank=rank,
            )
            for rank, cand in enumerate(scored[:top_k], start=1)
        ]

    def search_sparse(
        self,
        query: str,
        principal: Principal,
        top_k: int = 10,
    ) -> List[RetrievalCandidate]:
        authorized = self._authorized_chunks(principal)
        if not authorized:
            return []
        query_tokens = tokenize(query)
        if not query_tokens:
            return []

        doc_tokens_list = [tokenize(f"{c.heading} {c.text}") for c in authorized]
        num_docs = len(authorized)
        avg_dl = sum(len(toks) for toks in doc_tokens_list) / float(num_docs) or 1.0

        doc_freqs: Counter[str] = Counter()
        for toks in doc_tokens_list:
            for token in set(toks):
                doc_freqs[token] += 1

        scored: List[RetrievalCandidate] = []
        for chunk, toks in zip(authorized, doc_tokens_list):
            tf = Counter(toks)
            dl = len(toks)
            score = 0.0
            for q_tok in set(query_tokens):
                freq = tf.get(q_tok, 0)
                if freq == 0:
                    continue
                df = doc_freqs[q_tok]
                idf = math.log(1.0 + (num_docs - df + 0.5) / (df + 0.5))
                if HAS_DIGIT_RE.search(q_tok):
                    idf *= 2.0
                denom = freq + self._k1 * (1.0 - self._b + self._b * (dl / avg_dl))
                score += idf * (freq * (self._k1 + 1.0)) / denom
            if score > 0.0:
                scored.append(
                    RetrievalCandidate(
                        chunk=chunk,
                        score=score,
                        sparse_score=score,
                    )
                )
        scored.sort(key=lambda c: (-c.sparse_score, c.chunk.chunk_id))
        return [
            RetrievalCandidate(
                chunk=cand.chunk,
                score=cand.sparse_score,
                sparse_score=cand.sparse_score,
                sparse_rank=rank,
            )
            for rank, cand in enumerate(scored[:top_k], start=1)
        ]


class HeuristicReranker:
    """Deterministic reranker blending RRF score with exact-term and heading overlap."""

    def rerank(
        self,
        query: str,
        candidates: Sequence[RetrievalCandidate],
        top_k: int = 5,
    ) -> List[RetrievalCandidate]:
        query_tokens = set(tokenize(query))
        exact_ids = {tok for tok in query_tokens if HAS_DIGIT_RE.search(tok)}
        reranked: List[RetrievalCandidate] = []
        for cand in candidates:
            chunk_tokens = set(tokenize(cand.chunk.text))
            heading_tokens = set(tokenize(cand.chunk.heading))
            coverage = (
                len(query_tokens.intersection(chunk_tokens)) / float(len(query_tokens))
                if query_tokens
                else 0.0
            )
            heading_bonus = (
                0.015 * len(query_tokens.intersection(heading_tokens))
                if heading_tokens
                else 0.0
            )
            exact_bonus = 0.05 * len(exact_ids.intersection(chunk_tokens | heading_tokens))
            final_score = cand.rrf_score + (0.02 * coverage) + heading_bonus + exact_bonus
            reranked.append(
                RetrievalCandidate(
                    chunk=cand.chunk,
                    score=final_score,
                    dense_score=cand.dense_score,
                    sparse_score=cand.sparse_score,
                    rrf_score=cand.rrf_score,
                    rerank_score=final_score,
                    dense_rank=cand.dense_rank,
                    sparse_rank=cand.sparse_rank,
                )
            )
        reranked.sort(key=lambda c: (-c.score, c.chunk.chunk_id))
        return reranked[:top_k]


class InMemoryCheckpointStore:
    """Thread-safe-enough in-memory checkpoint store returning defensive copies."""

    def __init__(self) -> None:
        self._store: Dict[str, Dict[str, Any]] = {}

    def save(self, checkpoint_id: str, state: Dict[str, Any]) -> None:
        self._store[checkpoint_id] = copy.deepcopy(state)

    def load(self, checkpoint_id: str) -> Optional[Dict[str, Any]]:
        if checkpoint_id not in self._store:
            return None
        return copy.deepcopy(self._store[checkpoint_id])


class InMemoryEventPublisher:
    """Captures emitted CloudEvents 1.0 envelopes for verification and auditing."""

    def __init__(self) -> None:
        self.events: List[CloudEvent] = []

    def publish(self, event: CloudEvent) -> None:
        self.events.append(event)


class InMemoryMcpToolRegistry:
    """Schema-validated MCP tool registry enforcing flat objects with < 8 parameters."""

    def __init__(self) -> None:
        self._tools: Dict[str, ToolDefinition] = {}

    def register(self, tool: ToolDefinition) -> None:
        if len(tool.properties) > MAX_MCP_TOOL_PARAMS:
            raise ValueError(
                f"Tool '{tool.name}' has {len(tool.properties)} parameters; "
                f"max allowed is {MAX_MCP_TOOL_PARAMS} (< 8 flat params)."
            )
        for param_name, param_type in tool.properties.items():
            if param_type not in _SUPPORTED_JSON_TYPES:
                raise ValueError(
                    f"Tool '{tool.name}' parameter '{param_name}' uses non-flat/unsupported "
                    f"type '{param_type}'."
                )
        for req in tool.required:
            if req not in tool.properties:
                raise ValueError(
                    f"Tool '{tool.name}' marks unknown parameter '{req}' as required."
                )
        self._tools[tool.name] = tool

    def list_tools(self) -> List[ToolDefinition]:
        return list(self._tools.values())

    def execute(self, name: str, arguments: Dict[str, Any]) -> Any:
        if name not in self._tools:
            raise KeyError(f"Unknown MCP tool: {name}")
        tool = self._tools[name]
        if not isinstance(arguments, dict):
            raise TypeError(f"Arguments for tool '{name}' must be a flat JSON object.")
        unknown = set(arguments) - set(tool.properties)
        if unknown:
            raise ValueError(f"Unexpected arguments for tool '{name}': {sorted(unknown)}")
        missing = [req for req in tool.required if req not in arguments]
        if missing:
            raise ValueError(f"Missing required arguments for tool '{name}': {missing}")
        for key, value in arguments.items():
            expected_name = tool.properties[key]
            expected_type = _SUPPORTED_JSON_TYPES[expected_name]
            if expected_name in ("integer", "number") and isinstance(value, bool):
                raise TypeError(f"Argument '{key}' must be {expected_name}, got boolean.")
            if not isinstance(value, expected_type):
                raise TypeError(
                    f"Argument '{key}' must be {expected_name}, got {type(value).__name__}."
                )
        return tool.handler(dict(arguments))


def build_sample_tool_registry() -> InMemoryMcpToolRegistry:
    """Create a registry preloaded with generic, flat-schema reference MCP tools."""
    registry = InMemoryMcpToolRegistry()

    registry.register(
        ToolDefinition(
            name="echo_lookup",
            description="Return normalized metadata for a generic identifier.",
            properties={"identifier": "string", "include_summary": "boolean"},
            required=("identifier",),
            handler=lambda args: {
                "identifier": args["identifier"].upper(),
                "found": True,
                "summary": (
                    f"Reference record for {args['identifier'].upper()}"
                    if args.get("include_summary", True)
                    else ""
                ),
            },
        )
    )
    registry.register(
        ToolDefinition(
            name="compute_budget",
            description="Add two numeric units and compare against an optional ceiling.",
            properties={"primary": "number", "secondary": "number", "limit": "number"},
            required=("primary", "secondary"),
            handler=lambda args: {
                "total": args["primary"] + args["secondary"],
                "within_limit": (
                    (args["primary"] + args["secondary"]) <= args["limit"]
                    if "limit" in args
                    else True
                ),
            },
        )
    )
    return registry


class DeterministicModelGateway:
    """Bounded deterministic mock ModelGatewayPort for local runtime and testing."""

    def __init__(self, model_name: str = "ivaldi-mock-1", force_loop: bool = False) -> None:
        self.model_name = model_name
        self._force_loop = force_loop

    def decide_next_step(
        self,
        goal: str,
        history: Sequence[Dict[str, Any]],
        available_tools: Sequence[str],
        step: int,
        max_steps: int,
    ) -> Dict[str, Any]:
        input_tokens = max(12, len(goal.split()) * 3 + len(history) * 8)
        if self._force_loop:
            tool_name = available_tools[0] if available_tools else "echo_lookup"
            return {
                "action": "tool_call",
                "tool_name": tool_name,
                "arguments": {"identifier": f"STEP-{step}"},
                "usage": {"input_tokens": input_tokens, "output_tokens": 14},
            }

        tool_results = [item for item in history if item.get("role") == "tool"]
        if not tool_results and "echo_lookup" in available_tools:
            id_match = re.search(r"[A-Za-z]+-\d+", goal)
            identifier = id_match.group(0) if id_match else "REF-001"
            return {
                "action": "tool_call",
                "tool_name": "echo_lookup",
                "arguments": {"identifier": identifier, "include_summary": True},
                "usage": {"input_tokens": input_tokens, "output_tokens": 18},
            }

        last_tool = tool_results[-1]["result"] if tool_results else {}
        return {
            "action": "final_answer",
            "content": (
                f"Completed goal '{goal}' using {len(tool_results)} tool call(s). "
                f"Latest evidence: {last_tool}."
            ),
            "usage": {"input_tokens": input_tokens, "output_tokens": 24},
        }

    def synthesize_answer(
        self,
        query: str,
        candidates: Sequence[RetrievalCandidate],
    ) -> str:
        if not candidates:
            return f"No authorized context found for query: {query}"
        lines = [f"Grounded answer for '{query}':"]
        for idx, cand in enumerate(candidates, start=1):
            snippet = " ".join(cand.chunk.text.strip().split())[:180]
            lines.append(f"[{idx}] ({cand.chunk.chunk_id}) {snippet}")
        return " ".join(lines)
