"""Dual-Plane Hybrid RAG: Async Ingestion Plane & Sync ACL-Filtered Serving Plane."""

from __future__ import annotations

import re
from typing import Any, Dict, FrozenSet, List, Optional, Sequence, Tuple

from ivaldi_py.domain.models import (
    Citation,
    CloudEvent,
    DocumentChunk,
    GroundedAnswer,
    Principal,
    RetrievalCandidate,
    utc_now_iso,
)
from ivaldi_py.domain.tracing import ensure_traceparent
from ivaldi_py.ports.interfaces import (
    EventPublisherPort,
    HybridIndexPort,
    ModelGatewayPort,
    RerankerPort,
)

HEADING_RE = re.compile(r"^(#{1,6})\s+(.*)$")
DEFAULT_RRF_K = 60


def chunk_document(
    document_id: str,
    text: str,
    allowed_principals: Sequence[str],
    max_chars: int = 400,
    metadata: Optional[Dict[str, Any]] = None,
) -> List[DocumentChunk]:
    """Structure-aware chunker preserving markdown headings and ACL metadata."""
    acl: FrozenSet[str] = frozenset(p.strip() for p in allowed_principals if p.strip())
    sections: List[Tuple[str, List[str]]] = []
    current_heading = ""
    current_paragraphs: List[str] = []

    raw_blocks = re.split(r"\n\s*\n", text.strip()) if text.strip() else []
    for block in raw_blocks:
        lines = [line.rstrip() for line in block.splitlines() if line.strip()]
        if not lines:
            continue
        heading_match = HEADING_RE.match(lines[0].strip())
        if heading_match:
            if current_paragraphs:
                sections.append((current_heading, current_paragraphs))
                current_paragraphs = []
            current_heading = heading_match.group(2).strip()
            body = "\n".join(lines[1:]).strip()
            if body:
                current_paragraphs.append(body)
        else:
            current_paragraphs.append("\n".join(lines).strip())
    if current_paragraphs or (current_heading and not sections):
        sections.append((current_heading, current_paragraphs))

    chunks: List[DocumentChunk] = []
    chunk_index = 0
    for heading, paragraphs in sections:
        buffer = ""
        if not paragraphs:
            chunk_index += 1
            chunks.append(
                DocumentChunk(
                    chunk_id=f"{document_id}#c{chunk_index}",
                    document_id=document_id,
                    heading=heading,
                    text=heading,
                    allowed_principals=acl,
                    metadata=dict(metadata or {}),
                )
            )
            continue

        for para in paragraphs:
            candidate_text = f"{buffer}\n\n{para}".strip() if buffer else para
            if buffer and len(candidate_text) > max_chars:
                chunk_index += 1
                chunks.append(
                    DocumentChunk(
                        chunk_id=f"{document_id}#c{chunk_index}",
                        document_id=document_id,
                        heading=heading,
                        text=buffer,
                        allowed_principals=acl,
                        metadata=dict(metadata or {}),
                    )
                )
                buffer = para
            else:
                buffer = candidate_text
        if buffer:
            chunk_index += 1
            chunks.append(
                DocumentChunk(
                    chunk_id=f"{document_id}#c{chunk_index}",
                    document_id=document_id,
                    heading=heading,
                    text=buffer,
                    allowed_principals=acl,
                    metadata=dict(metadata or {}),
                )
            )
    return chunks


def reciprocal_rank_fusion(
    dense_results: Sequence[RetrievalCandidate],
    sparse_results: Sequence[RetrievalCandidate],
    k: int = DEFAULT_RRF_K,
) -> List[RetrievalCandidate]:
    """Fuse dense and sparse candidate rankings using Reciprocal Rank Fusion (k=60)."""
    merged: Dict[str, Dict[str, Any]] = {}

    for rank, cand in enumerate(dense_results, start=1):
        cid = cand.chunk.chunk_id
        entry = merged.setdefault(
            cid,
            {
                "chunk": cand.chunk,
                "dense_score": 0.0,
                "sparse_score": 0.0,
                "rrf_score": 0.0,
                "dense_rank": None,
                "sparse_rank": None,
            },
        )
        entry["dense_score"] = cand.dense_score
        entry["dense_rank"] = rank
        entry["rrf_score"] += 1.0 / (k + rank)

    for rank, cand in enumerate(sparse_results, start=1):
        cid = cand.chunk.chunk_id
        entry = merged.setdefault(
            cid,
            {
                "chunk": cand.chunk,
                "dense_score": 0.0,
                "sparse_score": 0.0,
                "rrf_score": 0.0,
                "dense_rank": None,
                "sparse_rank": None,
            },
        )
        entry["sparse_score"] = cand.sparse_score
        entry["sparse_rank"] = rank
        entry["rrf_score"] += 1.0 / (k + rank)

    fused = [
        RetrievalCandidate(
            chunk=data["chunk"],
            score=data["rrf_score"],
            dense_score=data["dense_score"],
            sparse_score=data["sparse_score"],
            rrf_score=data["rrf_score"],
            dense_rank=data["dense_rank"],
            sparse_rank=data["sparse_rank"],
        )
        for data in merged.values()
    ]
    fused.sort(key=lambda c: (-c.rrf_score, c.chunk.chunk_id))
    return fused


class HybridRagPipeline:
    """Orchestrates Dual-Plane Hybrid RAG via hexagonal ports."""

    def __init__(
        self,
        index: HybridIndexPort,
        reranker: RerankerPort,
        model_gateway: ModelGatewayPort,
        event_publisher: EventPublisherPort,
        source_uri: str = "/services/python",
        rrf_k: int = DEFAULT_RRF_K,
    ) -> None:
        self._index = index
        self._reranker = reranker
        self._model_gateway = model_gateway
        self._event_publisher = event_publisher
        self._source_uri = source_uri
        self._rrf_k = rrf_k

    def ingest(
        self,
        document_id: str,
        text: str,
        allowed_principals: Sequence[str],
        traceparent: Optional[str] = None,
        metadata: Optional[Dict[str, Any]] = None,
        max_chars: int = 400,
        tenant_id: str = "default",
        embedding_model: str = "concept-vector-v1",
    ) -> Tuple[List[DocumentChunk], CloudEvent]:
        """Async ingestion plane: chunk, attach ACLs, upsert, emit CloudEvent 1.0."""
        active_traceparent = ensure_traceparent(traceparent)
        chunks = chunk_document(
            document_id=document_id,
            text=text,
            allowed_principals=allowed_principals,
            max_chars=max_chars,
            metadata=metadata,
        )
        upserted_count = self._index.upsert(chunks)
        event = CloudEvent(
            type="rag.document.ingested.v1",
            source=self._source_uri,
            traceparent=active_traceparent,
            data={
                "document_id": document_id,
                "tenant_id": tenant_id,
                "allowed_principals": sorted({p for c in chunks for p in c.allowed_principals}),
                "chunk_count": upserted_count,
                "embedding_model": embedding_model,
                "ingested_at": utc_now_iso(),
            },
        )
        self._event_publisher.publish(event)
        return chunks, event

    def retrieve(
        self,
        query: str,
        principal: Principal,
        top_k: int = 5,
        candidate_pool: int = 10,
    ) -> List[RetrievalCandidate]:
        """Sync retrieval plane: pre-scoring ACL -> dense + BM25 -> RRF -> rerank."""
        dense = self._index.search_dense(query=query, principal=principal, top_k=candidate_pool)
        sparse = self._index.search_sparse(query=query, principal=principal, top_k=candidate_pool)
        fused = reciprocal_rank_fusion(dense, sparse, k=self._rrf_k)
        # Defense-in-depth invariant check before reranking/prompt assembly.
        authorized_fused = [cand for cand in fused if cand.chunk.is_accessible_by(principal)]
        return self._reranker.rerank(query=query, candidates=authorized_fused, top_k=top_k)

    def query(
        self,
        query: str,
        principal: Principal,
        top_k: int = 5,
        traceparent: Optional[str] = None,
    ) -> GroundedAnswer:
        """Execute full sync serving plane and return a citation-grounded answer."""
        active_traceparent = ensure_traceparent(traceparent)
        candidates = self.retrieve(query=query, principal=principal, top_k=top_k)
        answer_text = self._model_gateway.synthesize_answer(query=query, candidates=candidates)
        citations = tuple(
            Citation(
                chunk_id=cand.chunk.chunk_id,
                document_id=cand.chunk.document_id,
                score=round(cand.score, 6),
                snippet=" ".join(cand.chunk.text.strip().split())[:160],
            )
            for cand in candidates
        )
        return GroundedAnswer(
            query=query,
            answer=answer_text,
            citations=citations,
            traceparent=active_traceparent,
            candidate_count=len(candidates),
        )
