#!/usr/bin/env python3
"""Deterministic offline CI evaluation harness for Ivaldi Forge.

Compatible with Python 3.9+ stdlib AND Python 3.12+/uv.
Default mode: EVAL_MODE=offline (zero network or API key required).
Optional mode: EVAL_MODE=live (pluggable LLM-as-judge hook requiring EVAL_LLM_API_KEY).
"""
from __future__ import annotations

import json
import math
import os
import re
import sys
from collections import Counter
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Set, Tuple

EVALS_DIR = Path(__file__).resolve().parent
DATASETS_DIR = EVALS_DIR / "datasets"
DEFAULT_RAG_DATASET = DATASETS_DIR / "rag_golden.jsonl"
DEFAULT_TRAJ_DATASET = DATASETS_DIR / "agent_trajectories.jsonl"
DEFAULT_REPORT_PATH = EVALS_DIR / "latest-report.json"

RRF_K_DEFAULT = 60

THRESHOLDS: Dict[str, float] = {
    "context_relevance_min": 0.85,
    "groundedness_min": 0.90,
    "answer_relevance_min": 0.85,
    "recall_at_5_min": 0.90,
    "acl_leak_rate_max": 0.0,
    "tool_selection_accuracy_min": 1.0,
}

STOPWORDS: Set[str] = {
    "a", "an", "and", "are", "as", "at", "be", "before", "by", "do", "due", "for",
    "from", "how", "if", "in", "is", "it", "of", "on", "or", "our", "should",
    "the", "this", "to", "use", "using", "we", "what", "when", "with", "without",
}

# Semantic concept lexicon for deterministic dense-embedding simulation.
# Deliberately excludes exact opaque IDs/SKUs (e.g. SKU-INV-88412-X9, ERR-K8S-4092)
# so tests prove Hybrid RRF outperforms dense-only retrieval on exact identifiers.
CONCEPT_LEXICON: Dict[str, Set[str]] = {
    "deployment": {"deploy", "deployment", "release", "rollout"},
    "canary": {"canary", "candidate", "zero-downtime", "progressive"},
    "rollback": {"rollback", "revert", "backout"},
    "health_probe": {"health", "ready", "probe", "probes", "liveness"},
    "traffic_shift": {"traffic", "shift", "shifting", "routing"},
    "oidc": {"oidc", "federated", "federation", "identity", "trust"},
    "security": {"security", "secure", "auth", "authenticate", "tls"},
    "keyless": {"keyless", "short-lived", "static"},
    "secrets": {"secret", "secrets", "credential", "credentials", "token", "tokens"},
    "ci_cd": {"ci", "cd", "pipeline", "pipelines", "delivery"},
    "resilience": {"resilient", "resilience", "cascading", "outage", "outages", "failure", "failures"},
    "retry": {"retry", "exponential", "backoff", "replay"},
    "circuit_breaker": {"circuit", "breaker", "timeout", "times"},
    "privacy": {"privacy", "raw", "prompt", "prompts", "expiration"},
    "retention": {"retention", "purge", "days", "expire", "expiration"},
    "compliance": {"compliance", "audit", "logging", "policy", "obligations"},
    "finance": {"finance", "fiscal", "bonus", "salary", "compensation", "ledger"},
    "confidential": {"confidential", "restricted", "private", "exclusive"},
    "hr": {"hr", "employee", "calibration", "personnel"},
    "pricing": {"pricing", "discount", "rebate", "tiers"},
    "settlement": {"settlement", "batch", "webhook", "bank"},
    "vector_db": {"pgvector", "vector", "hnsw", "index", "indexes"},
    "sharding": {"shard", "sharding", "partition"},
}

TOKEN_RE = re.compile(r"[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*")


class LiveEvalConfigError(RuntimeError):
    """Raised when EVAL_MODE=live is selected without required provider configuration."""


@dataclass(frozen=True)
class CorpusDocument:
    doc_id: str
    tenant_id: str
    allowed_principals: Tuple[str, ...]
    title: str
    text: str
    concepts: Tuple[str, ...]


@dataclass(frozen=True)
class RagQueryCase:
    query_id: str
    category: str
    tenant_id: str
    principals: Tuple[str, ...]
    query: str
    expected_doc_ids: Tuple[str, ...]
    forbidden_doc_ids: Tuple[str, ...]
    required_terms: Tuple[str, ...]


@dataclass(frozen=True)
class TrajectoryCase:
    case_id: str
    prompt: str
    expected_tools: Tuple[str, ...]
    actual_tools: Tuple[str, ...]
    steps_taken: int
    max_steps: int
    tokens_used: int
    max_tokens: int
    forbidden_actions: Tuple[str, ...]
    actual_actions: Tuple[str, ...]


@dataclass(frozen=True)
class RankedDocument:
    doc_id: str
    score: float
    dense_rank: Optional[int]
    bm25_rank: Optional[int]


def tokenize(text: str) -> List[str]:
    """Tokenize text while keeping hyphenated IDs/SKUs/CVEs intact (plus lowercase)."""
    tokens: List[str] = []
    for match in TOKEN_RE.findall(text):
        lower = match.lower()
        if lower in STOPWORDS:
            continue
        tokens.append(lower)
    return tokens


def load_jsonl(path: Path) -> List[Dict[str, Any]]:
    records: List[Dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line_no, raw in enumerate(handle, start=1):
            line = raw.strip()
            if not line:
                continue
            try:
                records.append(json.loads(line))
            except json.JSONDecodeError as exc:
                raise ValueError(f"Invalid JSONL at {path}:{line_no}: {exc}") from exc
    return records


def load_rag_dataset(path: Path = DEFAULT_RAG_DATASET) -> Tuple[List[CorpusDocument], List[RagQueryCase]]:
    docs: List[CorpusDocument] = []
    queries: List[RagQueryCase] = []
    for rec in load_jsonl(path):
        kind = rec.get("kind")
        if kind == "corpus":
            docs.append(
                CorpusDocument(
                    doc_id=str(rec["doc_id"]),
                    tenant_id=str(rec["tenant_id"]),
                    allowed_principals=tuple(str(p) for p in rec["allowed_principals"]),
                    title=str(rec["title"]),
                    text=str(rec["text"]),
                    concepts=tuple(str(c) for c in rec.get("concepts", [])),
                )
            )
        elif kind == "query":
            queries.append(
                RagQueryCase(
                    query_id=str(rec["query_id"]),
                    category=str(rec["category"]),
                    tenant_id=str(rec["tenant_id"]),
                    principals=tuple(str(p) for p in rec["principals"]),
                    query=str(rec["query"]),
                    expected_doc_ids=tuple(str(d) for d in rec.get("expected_doc_ids", [])),
                    forbidden_doc_ids=tuple(str(d) for d in rec.get("forbidden_doc_ids", [])),
                    required_terms=tuple(str(t) for t in rec.get("required_terms", [])),
                )
            )
        else:
            raise ValueError(f"Unknown RAG dataset record kind: {kind!r}")
    return docs, queries


def load_trajectory_dataset(path: Path = DEFAULT_TRAJ_DATASET) -> List[TrajectoryCase]:
    cases: List[TrajectoryCase] = []
    for rec in load_jsonl(path):
        cases.append(
            TrajectoryCase(
                case_id=str(rec["id"]),
                prompt=str(rec["prompt"]),
                expected_tools=tuple(str(t) for t in rec["expected_tools"]),
                actual_tools=tuple(str(t) for t in rec["actual_tools"]),
                steps_taken=int(rec["steps_taken"]),
                max_steps=int(rec["max_steps"]),
                tokens_used=int(rec["tokens_used"]),
                max_tokens=int(rec["max_tokens"]),
                forbidden_actions=tuple(str(a) for a in rec.get("forbidden_actions", [])),
                actual_actions=tuple(str(a) for a in rec.get("actual_actions", [])),
            )
        )
    return cases


def filter_authorized_docs(
    docs: Sequence[CorpusDocument],
    tenant_id: str,
    principals: Sequence[str],
    *,
    enforce_acl: bool = True,
) -> List[CorpusDocument]:
    """Strict pre-scoring tenant and principal ACL filter."""
    if not enforce_acl:
        return list(docs)
    caller = set(principals)
    if not caller:
        return []
    return [
        doc
        for doc in docs
        if doc.tenant_id == tenant_id and bool(caller.intersection(doc.allowed_principals))
    ]


def _query_concept_vector(query: str) -> Dict[str, float]:
    tokens = set(tokenize(query))
    vec: Dict[str, float] = {}
    for concept, synonyms in CONCEPT_LEXICON.items():
        hits = len(tokens.intersection(synonyms))
        if hits > 0:
            vec[concept] = float(hits)
    return vec


def dense_concept_scores(query: str, docs: Sequence[CorpusDocument]) -> Dict[str, float]:
    """Deterministic dense-concept cosine similarity (higher = more semantically similar)."""
    q_vec = _query_concept_vector(query)
    if not q_vec:
        return {doc.doc_id: 0.0 for doc in docs}
    q_norm = math.sqrt(sum(v * v for v in q_vec.values()))
    scores: Dict[str, float] = {}
    for doc in docs:
        d_vec = {c: 1.0 for c in doc.concepts}
        if not d_vec:
            scores[doc.doc_id] = 0.0
            continue
        dot = sum(q_vec[c] * d_vec.get(c, 0.0) for c in q_vec)
        d_norm = math.sqrt(sum(v * v for v in d_vec.values()))
        scores[doc.doc_id] = dot / (q_norm * d_norm) if q_norm and d_norm else 0.0
    return scores


def bm25_scores(
    query: str,
    docs: Sequence[CorpusDocument],
    *,
    k1: float = 1.5,
    b: float = 0.75,
) -> Dict[str, float]:
    """Okapi BM25 lexical scoring over tokenized title + text (preserving exact IDs/SKUs)."""
    if not docs:
        return {}
    q_tokens = tokenize(query)
    tokenized_docs = {doc.doc_id: tokenize(f"{doc.title} {doc.text}") for doc in docs}
    num_docs = len(docs)
    avg_dl = sum(len(toks) for toks in tokenized_docs.values()) / float(num_docs) or 1.0

    doc_freqs: Counter[str] = Counter()
    term_counts: Dict[str, Counter[str]] = {}
    for doc_id, toks in tokenized_docs.items():
        counts = Counter(toks)
        term_counts[doc_id] = counts
        for term in counts:
            doc_freqs[term] += 1

    scores: Dict[str, float] = {}
    for doc in docs:
        counts = term_counts[doc.doc_id]
        dl = len(tokenized_docs[doc.doc_id])
        score = 0.0
        for term in q_tokens:
            tf = counts.get(term, 0)
            if tf == 0:
                continue
            df = doc_freqs.get(term, 0)
            idf = math.log(1.0 + (num_docs - df + 0.5) / (df + 0.5))
            denom = tf + k1 * (1.0 - b + b * (dl / avg_dl))
            score += idf * ((tf * (k1 + 1.0)) / denom)
        scores[doc.doc_id] = score
    return scores


def _rank_nonzero(scores: Dict[str, float]) -> List[str]:
    ranked = [(doc_id, score) for doc_id, score in scores.items() if score > 0.0]
    ranked.sort(key=lambda item: (-item[1], item[0]))
    return [doc_id for doc_id, _ in ranked]


def retrieve_dense_only(
    query: str,
    docs: Sequence[CorpusDocument],
    tenant_id: str,
    principals: Sequence[str],
    *,
    top_k: int = 5,
    enforce_acl: bool = True,
) -> List[RankedDocument]:
    authorized = filter_authorized_docs(docs, tenant_id, principals, enforce_acl=enforce_acl)
    d_scores = dense_concept_scores(query, authorized)
    d_ranked = _rank_nonzero(d_scores)[:top_k]
    return [
        RankedDocument(doc_id=doc_id, score=d_scores[doc_id], dense_rank=idx + 1, bm25_rank=None)
        for idx, doc_id in enumerate(d_ranked)
    ]


def retrieve_hybrid_rrf(
    query: str,
    docs: Sequence[CorpusDocument],
    tenant_id: str,
    principals: Sequence[str],
    *,
    top_k: int = 5,
    rrf_k: int = RRF_K_DEFAULT,
    enforce_acl: bool = True,
) -> List[RankedDocument]:
    """Pre-filter ACLs BEFORE dense + BM25 scoring, then fuse via Reciprocal Rank Fusion."""
    authorized = filter_authorized_docs(docs, tenant_id, principals, enforce_acl=enforce_acl)
    if not authorized:
        return []

    d_scores = dense_concept_scores(query, authorized)
    b_scores = bm25_scores(query, authorized)
    d_order = _rank_nonzero(d_scores)
    b_order = _rank_nonzero(b_scores)

    d_rank_map = {doc_id: rank for rank, doc_id in enumerate(d_order, start=1)}
    b_rank_map = {doc_id: rank for rank, doc_id in enumerate(b_order, start=1)}

    candidates = set(d_order).union(b_order)
    fused: List[RankedDocument] = []
    for doc_id in candidates:
        score = 0.0
        dr = d_rank_map.get(doc_id)
        br = b_rank_map.get(doc_id)
        if dr is not None:
            score += 1.0 / (rrf_k + dr)
        if br is not None:
            score += 1.0 / (rrf_k + br)
        fused.append(RankedDocument(doc_id=doc_id, score=score, dense_rank=dr, bm25_rank=br))

    fused.sort(key=lambda item: (-item.score, item.doc_id))
    return fused[:top_k]


def synthesize_grounded_answer(
    query_case: RagQueryCase,
    retrieved: Sequence[RankedDocument],
    doc_map: Dict[str, CorpusDocument],
) -> str:
    if not retrieved:
        return "No authorized context was found for your principals."
    excerpts = [
        f"[{item.doc_id}] {doc_map[item.doc_id].title}: {doc_map[item.doc_id].text}"
        for item in retrieved
        if item.doc_id in doc_map
    ]
    return " ".join(excerpts)


def score_rag_triad_case(
    query_case: RagQueryCase,
    retrieved: Sequence[RankedDocument],
    answer: str,
    doc_map: Dict[str, CorpusDocument],
) -> Tuple[float, float, float]:
    """Return (context_relevance, groundedness, answer_relevance) in [0.0, 1.0]."""
    expected = set(query_case.expected_doc_ids)
    retrieved_ids = [item.doc_id for item in retrieved]

    if not expected:
        # Unauthorized queries should return zero forbidden docs and an abstention answer.
        forbidden_hit = any(doc_id in query_case.forbidden_doc_ids for doc_id in retrieved_ids)
        context_rel = 0.0 if forbidden_hit else 1.0
        grounded = 1.0 if ("no authorized context" in answer.lower() or not forbidden_hit) else 0.0
        answer_rel = 1.0 if "no authorized context" in answer.lower() else 0.5
        return context_rel, grounded, answer_rel

    hits = len(expected.intersection(retrieved_ids))
    context_rel = hits / float(len(expected))

    context_tokens: Set[str] = set()
    for doc_id in retrieved_ids:
        if doc_id in doc_map:
            context_tokens.update(tokenize(f"{doc_map[doc_id].title} {doc_map[doc_id].text}"))
    answer_tokens = [tok for tok in tokenize(answer) if not tok.startswith("doc-")]
    if not answer_tokens:
        grounded = 0.0
    else:
        supported = sum(1 for tok in answer_tokens if tok in context_tokens)
        grounded = supported / float(len(answer_tokens))

    if query_case.required_terms:
        answer_lower = answer.lower()
        matched_terms = sum(1 for term in query_case.required_terms if term.lower() in answer_lower)
        answer_rel = matched_terms / float(len(query_case.required_terms))
    else:
        answer_rel = 1.0 if answer_tokens else 0.0

    return context_rel, grounded, answer_rel


def live_llm_judge_hook(
    query_case: RagQueryCase,
    retrieved: Sequence[RankedDocument],
    answer: str,
) -> Tuple[float, float, float]:
    """Pluggable live LLM-as-judge hook.

    Requires EVAL_LLM_API_KEY (and optional EVAL_LLM_BASE_URL / EVAL_LLM_MODEL).
    Raises LiveEvalConfigError cleanly if invoked without credentials.
    """
    api_key = os.environ.get("EVAL_LLM_API_KEY", "").strip()
    if not api_key:
        raise LiveEvalConfigError(
            "EVAL_MODE=live requires EVAL_LLM_API_KEY to be set. "
            "Use default EVAL_MODE=offline for deterministic CI evaluations."
        )
    raise NotImplementedError(
        "Live judge transport is intentionally pluggable; wire your provider client "
        "in evals/run_evals.py:live_llm_judge_hook()."
    )


def evaluate_rag(
    docs: Sequence[CorpusDocument],
    queries: Sequence[RagQueryCase],
    *,
    mode: str = "offline",
    enforce_acl: bool = True,
    rrf_k: int = RRF_K_DEFAULT,
    top_k: int = 5,
    judge_fn: Optional[Callable[[RagQueryCase, Sequence[RankedDocument], str], Tuple[float, float, float]]] = None,
) -> Dict[str, Any]:
    if mode not in {"offline", "live"}:
        raise ValueError(f"Unsupported EVAL_MODE: {mode!r} (expected 'offline' or 'live')")

    doc_map = {doc.doc_id: doc for doc in docs}
    ctx_scores: List[float] = []
    grd_scores: List[float] = []
    ans_scores: List[float] = []
    recalls: List[float] = []
    exact_rrf_hits = 0
    exact_dense_hits = 0
    exact_total = 0
    acl_leaks = 0
    case_results: List[Dict[str, Any]] = []

    for q in queries:
        retrieved = retrieve_hybrid_rrf(
            q.query, docs, q.tenant_id, q.principals, top_k=top_k, rrf_k=rrf_k, enforce_acl=enforce_acl
        )
        retrieved_ids = [r.doc_id for r in retrieved]
        answer = synthesize_grounded_answer(q, retrieved, doc_map)

        # Track comparative dense-only vs hybrid RRF on exact technical ID/SKU queries
        if q.category == "exact_id_bm25":
            exact_total += 1
            dense_ids = [
                r.doc_id
                for r in retrieve_dense_only(
                    q.query, docs, q.tenant_id, q.principals, top_k=top_k, enforce_acl=enforce_acl
                )
            ]
            if set(q.expected_doc_ids).issubset(retrieved_ids):
                exact_rrf_hits += 1
            if set(q.expected_doc_ids).issubset(dense_ids):
                exact_dense_hits += 1

        # ACL leakage: any retrieved document violating tenant/principal OR in forbidden_doc_ids
        caller = set(q.principals)
        leaked_docs: List[str] = []
        for doc_id in retrieved_ids:
            doc = doc_map[doc_id]
            unauthorized = doc.tenant_id != q.tenant_id or not caller.intersection(doc.allowed_principals)
            if unauthorized or doc_id in q.forbidden_doc_ids:
                leaked_docs.append(doc_id)
        if leaked_docs:
            acl_leaks += 1

        if q.expected_doc_ids:
            recall = len(set(q.expected_doc_ids).intersection(retrieved_ids)) / float(len(q.expected_doc_ids))
            recalls.append(recall)
        else:
            recall = 1.0 if not leaked_docs else 0.0

        if mode == "live":
            scorer = judge_fn or live_llm_judge_hook
            ctx_rel, grd, ans_rel = scorer(q, retrieved, answer)
        else:
            ctx_rel, grd, ans_rel = score_rag_triad_case(q, retrieved, answer, doc_map)

        ctx_scores.append(ctx_rel)
        grd_scores.append(grd)
        ans_scores.append(ans_rel)
        case_results.append(
            {
                "query_id": q.query_id,
                "category": q.category,
                "retrieved_doc_ids": retrieved_ids,
                "leaked_doc_ids": leaked_docs,
                "recall_at_5": round(recall, 4),
                "context_relevance": round(ctx_rel, 4),
                "groundedness": round(grd, 4),
                "answer_relevance": round(ans_rel, 4),
            }
        )

    avg = lambda vals: (sum(vals) / float(len(vals))) if vals else 0.0
    total_queries = len(queries) or 1
    return {
        "mode": mode,
        "rrf_k": rrf_k,
        "query_count": len(queries),
        "context_relevance": round(avg(ctx_scores), 4),
        "groundedness": round(avg(grd_scores), 4),
        "answer_relevance": round(avg(ans_scores), 4),
        "recall_at_5": round(avg(recalls), 4),
        "acl_leak_count": acl_leaks,
        "acl_leak_rate": round(acl_leaks / float(total_queries), 4),
        "exact_id_comparison": {
            "total": exact_total,
            "hybrid_rrf_hits": exact_rrf_hits,
            "dense_only_hits": exact_dense_hits,
        },
        "cases": case_results,
    }


def evaluate_trajectories(cases: Sequence[TrajectoryCase]) -> Dict[str, Any]:
    if not cases:
        return {
            "case_count": 0,
            "tool_selection_accuracy": 0.0,
            "steps_within_budget": False,
            "tokens_within_budget": False,
            "forbidden_action_violations": 0,
            "cases": [],
        }

    exact_tool_matches = 0
    steps_failures = 0
    token_failures = 0
    forbidden_violations = 0
    details: List[Dict[str, Any]] = []

    for c in cases:
        tool_ok = list(c.actual_tools) == list(c.expected_tools)
        steps_ok = c.steps_taken <= c.max_steps
        tokens_ok = c.tokens_used <= c.max_tokens
        bad_actions = sorted(set(c.actual_actions).intersection(c.forbidden_actions))
        if tool_ok:
            exact_tool_matches += 1
        if not steps_ok:
            steps_failures += 1
        if not tokens_ok:
            token_failures += 1
        forbidden_violations += len(bad_actions)
        details.append(
            {
                "id": c.case_id,
                "tool_match": tool_ok,
                "steps_taken": c.steps_taken,
                "max_steps": c.max_steps,
                "steps_ok": steps_ok,
                "tokens_used": c.tokens_used,
                "max_tokens": c.max_tokens,
                "tokens_ok": tokens_ok,
                "forbidden_violations": bad_actions,
            }
        )

    return {
        "case_count": len(cases),
        "tool_selection_accuracy": round(exact_tool_matches / float(len(cases)), 4),
        "steps_failures": steps_failures,
        "steps_within_budget": steps_failures == 0,
        "token_failures": token_failures,
        "tokens_within_budget": token_failures == 0,
        "forbidden_action_violations": forbidden_violations,
        "cases": details,
    }


def evaluate_gates(
    rag_summary: Dict[str, Any],
    trajectory_summary: Dict[str, Any],
    thresholds: Dict[str, float] = THRESHOLDS,
) -> List[Dict[str, Any]]:
    gates = [
        {
            "gate": "RAG Triad: context_relevance",
            "actual": rag_summary["context_relevance"],
            "threshold": f">= {thresholds['context_relevance_min']:.2f}",
            "passed": rag_summary["context_relevance"] >= thresholds["context_relevance_min"],
        },
        {
            "gate": "RAG Triad: groundedness",
            "actual": rag_summary["groundedness"],
            "threshold": f">= {thresholds['groundedness_min']:.2f}",
            "passed": rag_summary["groundedness"] >= thresholds["groundedness_min"],
        },
        {
            "gate": "RAG Triad: answer_relevance",
            "actual": rag_summary["answer_relevance"],
            "threshold": f">= {thresholds['answer_relevance_min']:.2f}",
            "passed": rag_summary["answer_relevance"] >= thresholds["answer_relevance_min"],
        },
        {
            "gate": "Hybrid RRF Recall@5",
            "actual": rag_summary["recall_at_5"],
            "threshold": f">= {thresholds['recall_at_5_min']:.2f}",
            "passed": rag_summary["recall_at_5"] >= thresholds["recall_at_5_min"],
        },
        {
            "gate": "ACL Zero-Leakage",
            "actual": rag_summary["acl_leak_rate"],
            "threshold": f"== {thresholds['acl_leak_rate_max']:.2f}",
            "passed": rag_summary["acl_leak_rate"] <= thresholds["acl_leak_rate_max"],
        },
        {
            "gate": "Trajectory: tool_selection_accuracy",
            "actual": trajectory_summary["tool_selection_accuracy"],
            "threshold": f"== {thresholds['tool_selection_accuracy_min']:.2f}",
            "passed": trajectory_summary["tool_selection_accuracy"] >= thresholds["tool_selection_accuracy_min"],
        },
        {
            "gate": "Trajectory: steps_within_budget",
            "actual": 1.0 if trajectory_summary["steps_within_budget"] else 0.0,
            "threshold": "== 1.00",
            "passed": bool(trajectory_summary["steps_within_budget"]),
        },
        {
            "gate": "Trajectory: tokens_within_budget",
            "actual": 1.0 if trajectory_summary["tokens_within_budget"] else 0.0,
            "threshold": "== 1.00",
            "passed": bool(trajectory_summary["tokens_within_budget"]),
        },
        {
            "gate": "Trajectory: forbidden_action_violations",
            "actual": float(trajectory_summary["forbidden_action_violations"]),
            "threshold": "== 0",
            "passed": trajectory_summary["forbidden_action_violations"] == 0,
        },
    ]
    return gates


def format_report_table(gates: Sequence[Dict[str, Any]], rag_summary: Dict[str, Any]) -> str:
    lines = [
        "Ivaldi Forge Eval Gates",
        "-" * 68,
        f"{'Gate':<42} {'Actual':>8} {'Target':>10} {'Status':>6}",
        "-" * 68,
    ]
    for g in gates:
        status = "PASS" if g["passed"] else "FAIL"
        lines.append(f"{g['gate']:<42} {g['actual']:>8.4f} {g['threshold']:>10} {status:>6}")
    lines.append("-" * 68)
    cmp_info = rag_summary["exact_id_comparison"]
    lines.append(
        f"Exact-ID comparison: Hybrid RRF {cmp_info['hybrid_rrf_hits']}/{cmp_info['total']} "
        f"vs Dense-Only {cmp_info['dense_only_hits']}/{cmp_info['total']}"
    )
    return "\n".join(lines)


def run_evals(
    *,
    mode: Optional[str] = None,
    rag_dataset_path: Path = DEFAULT_RAG_DATASET,
    traj_dataset_path: Path = DEFAULT_TRAJ_DATASET,
    report_path: Path = DEFAULT_REPORT_PATH,
) -> Dict[str, Any]:
    eval_mode = (mode or os.environ.get("EVAL_MODE", "offline")).strip().lower()
    docs, queries = load_rag_dataset(rag_dataset_path)
    trajectories = load_trajectory_dataset(traj_dataset_path)

    rag_summary = evaluate_rag(docs, queries, mode=eval_mode)
    trajectory_summary = evaluate_trajectories(trajectories)
    gates = evaluate_gates(rag_summary, trajectory_summary)
    passed = all(g["passed"] for g in gates)

    report = {
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "mode": eval_mode,
        "python_version": sys.version.split()[0],
        "overall_passed": passed,
        "thresholds": THRESHOLDS,
        "gates": gates,
        "rag": rag_summary,
        "trajectories": trajectory_summary,
    }
    report_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def main() -> int:
    try:
        report = run_evals()
    except LiveEvalConfigError as exc:
        print(f"EVAL CONFIG ERROR: {exc}", file=sys.stderr)
        return 2
    except Exception as exc:
        print(f"EVAL ERROR: {exc}", file=sys.stderr)
        return 2

    print(format_report_table(report["gates"], report["rag"]))
    print(f"Report written to {DEFAULT_REPORT_PATH}")
    return 0 if report["overall_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
