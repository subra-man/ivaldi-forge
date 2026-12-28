"""Outbound port contracts defined with typing.Protocol (no vendor SDK imports)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional, Protocol, Sequence, runtime_checkable

from ivaldi_py.domain.models import (
    CloudEvent,
    DocumentChunk,
    Principal,
    RetrievalCandidate,
)

MAX_MCP_TOOL_PARAMS = 7  # Strictly < 8 flat parameters


@dataclass(frozen=True)
class ToolDefinition:
    """Schema metadata for a flat-parameter MCP tool."""

    name: str
    description: str
    properties: Dict[str, str]
    required: Sequence[str]
    handler: Callable[[Dict[str, Any]], Any]


@runtime_checkable
class ModelGatewayPort(Protocol):
    """Port for invoking an LLM completion / agent step decision."""

    model_name: str

    def decide_next_step(
        self,
        goal: str,
        history: Sequence[Dict[str, Any]],
        available_tools: Sequence[str],
        step: int,
        max_steps: int,
    ) -> Dict[str, Any]:
        """Return a structured decision dict with action, content/tool_name/arguments, usage."""
        ...

    def synthesize_answer(
        self,
        query: str,
        candidates: Sequence[RetrievalCandidate],
    ) -> str:
        """Assemble a grounded answer string from authorized retrieval candidates."""
        ...


@runtime_checkable
class HybridIndexPort(Protocol):
    """Port for dual dense + sparse indexing with mandatory pre-scoring ACL filtering."""

    def upsert(self, chunks: Sequence[DocumentChunk]) -> int:
        """Persist document chunks and return the number upserted."""
        ...

    def search_dense(
        self,
        query: str,
        principal: Principal,
        top_k: int = 10,
    ) -> List[RetrievalCandidate]:
        """Return ACL-filtered dense similarity candidates ordered best-first."""
        ...

    def search_sparse(
        self,
        query: str,
        principal: Principal,
        top_k: int = 10,
    ) -> List[RetrievalCandidate]:
        """Return ACL-filtered BM25 lexical candidates ordered best-first."""
        ...


@runtime_checkable
class RerankerPort(Protocol):
    """Port for cross-encoder or heuristic reranking of fused candidates."""

    def rerank(
        self,
        query: str,
        candidates: Sequence[RetrievalCandidate],
        top_k: int = 5,
    ) -> List[RetrievalCandidate]:
        """Return top_k reranked candidates ordered best-first."""
        ...


@runtime_checkable
class McpToolRegistryPort(Protocol):
    """Port for registering, listing, validating, and invoking MCP tools."""

    def register(self, tool: ToolDefinition) -> None:
        """Register a tool after enforcing flat schema (< 8 params)."""
        ...

    def list_tools(self) -> List[ToolDefinition]:
        """Return all registered tool definitions."""
        ...

    def execute(self, name: str, arguments: Dict[str, Any]) -> Any:
        """Validate arguments against schema and execute the named tool."""
        ...


@runtime_checkable
class CheckpointStorePort(Protocol):
    """Port for persisting and restoring bounded agent run checkpoints."""

    def save(self, checkpoint_id: str, state: Dict[str, Any]) -> None:
        """Persist a snapshot of agent runtime state."""
        ...

    def load(self, checkpoint_id: str) -> Optional[Dict[str, Any]]:
        """Load a previously saved snapshot, or None if not found."""
        ...


@runtime_checkable
class EventPublisherPort(Protocol):
    """Port for publishing CloudEvents 1.0 envelopes."""

    def publish(self, event: CloudEvent) -> None:
        """Publish a CloudEvent."""
        ...
