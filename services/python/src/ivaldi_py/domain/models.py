"""Pure domain dataclasses for Hybrid RAG, Agent Runtime, Observability, and CloudEvents."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, FrozenSet, List, Optional, Tuple
import uuid


def utc_now_iso() -> str:
    """Return an RFC 3339 UTC timestamp string."""
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


@dataclass(frozen=True)
class Principal:
    """Caller identity used for mandatory pre-scoring ACL enforcement."""

    subject_id: str
    roles: FrozenSet[str] = field(default_factory=frozenset)
    tenant_id: str = "default"

    def effective_principals(self) -> FrozenSet[str]:
        """Return all principal tokens that match ACL entries."""
        tokens = {self.subject_id, f"tenant:{self.tenant_id}"}
        tokens.update(f"role:{role}" for role in self.roles)
        tokens.update(self.roles)
        return frozenset(tokens)


@dataclass(frozen=True)
class DocumentChunk:
    """Indexed document chunk with attached ACL metadata."""

    chunk_id: str
    document_id: str
    text: str
    allowed_principals: FrozenSet[str]
    heading: str = ""
    metadata: Dict[str, Any] = field(default_factory=dict)

    def is_accessible_by(self, principal: Principal) -> bool:
        """Return True iff the principal is authorized to view this chunk."""
        if not self.allowed_principals:
            return False
        if "*" in self.allowed_principals:
            return True
        return bool(self.allowed_principals.intersection(principal.effective_principals()))


@dataclass(frozen=True)
class RetrievalCandidate:
    """Scored candidate emitted during retrieval, fusion, or reranking."""

    chunk: DocumentChunk
    score: float
    dense_score: float = 0.0
    sparse_score: float = 0.0
    rrf_score: float = 0.0
    rerank_score: Optional[float] = None
    dense_rank: Optional[int] = None
    sparse_rank: Optional[int] = None


@dataclass(frozen=True)
class Citation:
    """Grounding reference linking generated answer text to an authorized chunk."""

    chunk_id: str
    document_id: str
    score: float
    snippet: str


@dataclass(frozen=True)
class GroundedAnswer:
    """Answer assembled strictly from ACL-filtered, fused, and reranked chunks."""

    query: str
    answer: str
    citations: Tuple[Citation, ...]
    traceparent: str
    candidate_count: int


@dataclass(frozen=True)
class ToolCallRecord:
    """Record of a single schema-validated MCP tool execution."""

    step: int
    tool_name: str
    arguments: Dict[str, Any]
    result: Any
    error: Optional[str] = None


@dataclass(frozen=True)
class SpanRecord:
    """OpenTelemetry-compatible span carrying gen_ai.* semantic attributes."""

    traceparent: str
    span_id: str
    name: str
    attributes: Dict[str, Any]
    start_time: str = field(default_factory=utc_now_iso)
    end_time: str = field(default_factory=utc_now_iso)


@dataclass(frozen=True)
class AgentTrajectory:
    """Final trajectory returned by the bounded agent runtime."""

    run_id: str
    goal: str
    status: str
    final_answer: str
    steps_executed: int
    max_steps: int
    tool_calls: Tuple[ToolCallRecord, ...]
    spans: Tuple[SpanRecord, ...]
    traceparent: str
    checkpoint_id: str


@dataclass(frozen=True)
class CloudEvent:
    """CloudEvents 1.0 JSON envelope with W3C traceparent extension."""

    type: str
    source: str
    data: Dict[str, Any]
    traceparent: str
    id: str = field(default_factory=lambda: str(uuid.uuid4()))
    time: str = field(default_factory=utc_now_iso)
    specversion: str = "1.0"
    datacontenttype: str = "application/json"

    def to_dict(self) -> Dict[str, Any]:
        """Serialize to a CloudEvents 1.0 JSON-compatible dictionary."""
        return asdict(self)
