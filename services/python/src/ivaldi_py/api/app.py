"""Stdlib ThreadingHTTPServer API for ivaldi-py with W3C traceparent & graceful SIGTERM."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import signal
import sys
import threading
from typing import Any, Dict, Optional, Tuple
from urllib.parse import urlparse

from ivaldi_py import __version__
from ivaldi_py.adapters.in_memory import (
    DeterministicModelGateway,
    HeuristicReranker,
    InMemoryCheckpointStore,
    InMemoryEventPublisher,
    InMemoryHybridIndex,
    InMemoryMcpToolRegistry,
    build_sample_tool_registry,
)
from ivaldi_py.agent.runtime import BoundedAgentRuntime
from ivaldi_py.domain.models import Principal
from ivaldi_py.domain.tracing import ensure_traceparent
from ivaldi_py.rag.pipeline import HybridRagPipeline


@dataclass
class AppState:
    """Wired hexagonal application state."""

    index: InMemoryHybridIndex
    reranker: HeuristicReranker
    model_gateway: DeterministicModelGateway
    event_publisher: InMemoryEventPublisher
    checkpoint_store: InMemoryCheckpointStore
    tool_registry: InMemoryMcpToolRegistry
    rag_pipeline: HybridRagPipeline
    agent_runtime: BoundedAgentRuntime


def create_app_state() -> AppState:
    """Wire default in-memory adapters into RAG pipeline and bounded agent runtime."""
    index = InMemoryHybridIndex()
    reranker = HeuristicReranker()
    model_gateway = DeterministicModelGateway()
    event_publisher = InMemoryEventPublisher()
    checkpoint_store = InMemoryCheckpointStore()
    tool_registry = build_sample_tool_registry()
    rag_pipeline = HybridRagPipeline(
        index=index,
        reranker=reranker,
        model_gateway=model_gateway,
        event_publisher=event_publisher,
    )
    agent_runtime = BoundedAgentRuntime(
        model_gateway=model_gateway,
        tool_registry=tool_registry,
        checkpoint_store=checkpoint_store,
    )
    return AppState(
        index=index,
        reranker=reranker,
        model_gateway=model_gateway,
        event_publisher=event_publisher,
        checkpoint_store=checkpoint_store,
        tool_registry=tool_registry,
        rag_pipeline=rag_pipeline,
        agent_runtime=agent_runtime,
    )


def build_agent_card(base_url: str = "http://localhost:8080") -> Dict[str, Any]:
    """Return an A2A-compatible agent card JSON payload matching contracts/agents/a2a-agent-card.schema.json."""
    return {
        "name": "ivaldi-py",
        "description": "Reference Bounded Agent Runtime and Dual-Plane Hybrid RAG service.",
        "version": __version__,
        "url": base_url,
        "capabilities": {
            "streaming": False,
            "pushNotifications": False,
            "stateTransitionHistory": True,
        },
        "skills": [
            {
                "id": "hybrid-rag-query",
                "name": "ACL-Filtered Hybrid RAG Query",
                "description": "Dense + BM25 Reciprocal Rank Fusion (k=60) with mandatory pre-scoring ACL filter.",
                "tags": ["rag", "rrf", "acl"],
            },
            {
                "id": "bounded-agent-invoke",
                "name": "Bounded Agent Execution",
                "description": "max_steps bounded reasoning loop with schema-validated MCP tools and gen_ai.* spans.",
                "tags": ["agent", "mcp", "otel"],
            },
        ],
        "authentication": {
            "schemes": ["bearer"],
        },
    }


def _make_handler(state: AppState):
    class ServiceHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            sys.stderr.write(f"[ivaldi-py] {self.address_string()} - {format % args}\n")

        def _send_json(
            self,
            status: HTTPStatus,
            payload: Dict[str, Any],
            traceparent: str,
        ) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(int(status))
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("traceparent", traceparent)
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
            raw_len = self.headers.get("Content-Length")
            if not raw_len:
                return None, "Missing Content-Length header"
            try:
                length = int(raw_len)
            except ValueError:
                return None, "Invalid Content-Length header"
            if length < 0 or length > 2 * 1024 * 1024:
                return None, "Payload size out of bounds"
            raw = self.rfile.read(length)
            try:
                parsed = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                return None, f"Invalid JSON body: {exc}"
            if not isinstance(parsed, dict):
                return None, "JSON body must be an object"
            return parsed, None

        def do_GET(self) -> None:  # noqa: N802
            traceparent = ensure_traceparent(self.headers.get("traceparent"))
            path = urlparse(self.path).path

            if path == "/health":
                self._send_json(HTTPStatus.OK, {"status": "ok"}, traceparent)
                return
            if path == "/ready":
                self._send_json(HTTPStatus.OK, {"status": "ready"}, traceparent)
                return
            if path == "/.well-known/agent.json":
                host = self.headers.get("Host") or "localhost:8080"
                self._send_json(HTTPStatus.OK, build_agent_card(f"http://{host}"), traceparent)
                return
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "not_found"}, traceparent)

        def do_POST(self) -> None:  # noqa: N802
            traceparent = ensure_traceparent(self.headers.get("traceparent"))
            path = urlparse(self.path).path
            payload, err = self._read_json()
            if err or payload is None:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": err or "invalid_body"}, traceparent)
                return

            if path == "/v1/rag/ingest":
                self._handle_ingest(payload, traceparent)
                return
            if path == "/v1/rag/query":
                self._handle_query(payload, traceparent)
                return
            if path == "/v1/agent/invoke":
                self._handle_agent_invoke(payload, traceparent)
                return
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "not_found"}, traceparent)

        def _handle_ingest(self, payload: Dict[str, Any], traceparent: str) -> None:
            document_id = payload.get("document_id")
            text = payload.get("text")
            allowed_principals = payload.get("allowed_principals")
            if not isinstance(document_id, str) or not document_id.strip():
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "document_id is required"}, traceparent)
                return
            if not isinstance(text, str):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "text must be a string"}, traceparent)
                return
            if not isinstance(allowed_principals, list) or not all(
                isinstance(p, str) for p in allowed_principals
            ):
                self._send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "allowed_principals must be a list of strings"},
                    traceparent,
                )
                return
            tenant_id = payload.get("tenant_id", "default")
            if not isinstance(tenant_id, str) or not tenant_id.strip():
                tenant_id = "default"
            chunks, event = state.rag_pipeline.ingest(
                document_id=document_id.strip(),
                text=text,
                allowed_principals=allowed_principals,
                traceparent=traceparent,
                metadata=payload.get("metadata") if isinstance(payload.get("metadata"), dict) else None,
                tenant_id=tenant_id.strip(),
            )
            self._send_json(
                HTTPStatus.ACCEPTED,
                {
                    "status": "accepted",
                    "event_id": event.id,
                    "document_id": document_id.strip(),
                    "tenant_id": tenant_id.strip(),
                    "allowed_principals": event.data["allowed_principals"],
                    "chunk_count": len(chunks),
                    "chunk_ids": [c.chunk_id for c in chunks],
                    "event": event.to_dict(),
                    "traceparent": traceparent,
                },
                traceparent,
            )

        def _handle_query(self, payload: Dict[str, Any], traceparent: str) -> None:
            query = payload.get("query")
            principal_raw = payload.get("principal")
            if not isinstance(query, str) or not query.strip():
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "query is required"}, traceparent)
                return
            if not isinstance(principal_raw, dict) or not isinstance(
                principal_raw.get("subject_id"), str
            ):
                self._send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "principal.subject_id is required"},
                    traceparent,
                )
                return
            roles_raw = principal_raw.get("roles", [])
            if not isinstance(roles_raw, list) or not all(isinstance(r, str) for r in roles_raw):
                self._send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "principal.roles must be a list of strings"},
                    traceparent,
                )
                return
            principal = Principal(
                subject_id=principal_raw["subject_id"],
                roles=frozenset(roles_raw),
                tenant_id=str(principal_raw.get("tenant_id", "default")),
            )
            top_k = payload.get("top_k", 5)
            if not isinstance(top_k, int) or top_k < 1 or top_k > 50:
                self._send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "top_k must be an integer between 1 and 50"},
                    traceparent,
                )
                return
            answer = state.rag_pipeline.query(
                query=query,
                principal=principal,
                top_k=top_k,
                traceparent=traceparent,
            )
            self._send_json(
                HTTPStatus.OK,
                {
                    "query": answer.query,
                    "answer": answer.answer,
                    "citations": [asdict(c) for c in answer.citations],
                    "candidate_count": answer.candidate_count,
                    "traceparent": answer.traceparent,
                },
                traceparent,
            )

        def _handle_agent_invoke(self, payload: Dict[str, Any], traceparent: str) -> None:
            goal = payload.get("goal")
            if not isinstance(goal, str) or not goal.strip():
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "goal is required"}, traceparent)
                return
            max_steps = payload.get("max_steps")
            if max_steps is not None and (
                not isinstance(max_steps, int) or isinstance(max_steps, bool) or max_steps < 1
            ):
                self._send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "max_steps must be a positive integer"},
                    traceparent,
                )
                return
            checkpoint_id = payload.get("checkpoint_id")
            if checkpoint_id is not None and not isinstance(checkpoint_id, str):
                self._send_json(
                    HTTPStatus.BAD_REQUEST,
                    {"error": "checkpoint_id must be a string"},
                    traceparent,
                )
                return
            trajectory = state.agent_runtime.run(
                goal=goal,
                max_steps=max_steps,
                traceparent=traceparent,
                checkpoint_id=checkpoint_id,
            )
            self._send_json(
                HTTPStatus.OK,
                {
                    "run_id": trajectory.run_id,
                    "goal": trajectory.goal,
                    "status": trajectory.status,
                    "final_answer": trajectory.final_answer,
                    "steps_executed": trajectory.steps_executed,
                    "max_steps": trajectory.max_steps,
                    "tool_calls": [asdict(tc) for tc in trajectory.tool_calls],
                    "spans": [asdict(sp) for sp in trajectory.spans],
                    "checkpoint_id": trajectory.checkpoint_id,
                    "traceparent": trajectory.traceparent,
                },
                traceparent,
            )

    return ServiceHandler


def create_server(
    host: str = "0.0.0.0",
    port: int = 8080,
    state: Optional[AppState] = None,
) -> ThreadingHTTPServer:
    """Create a configured ThreadingHTTPServer ready to serve requests."""
    app_state = state or create_app_state()
    server = ThreadingHTTPServer((host, port), _make_handler(app_state))
    server.daemon_threads = True
    return server


def main() -> None:
    """Container entrypoint serving HTTP with graceful SIGTERM/SIGINT shutdown."""
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "8080"))
    server = create_server(host=host, port=port)
    shutdown_event = threading.Event()

    def _request_shutdown(signum: int, _frame: Any) -> None:
        if not shutdown_event.is_set():
            shutdown_event.set()
            sys.stderr.write(f"[ivaldi-py] Received signal {signum}, shutting down gracefully\n")
            threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, _request_shutdown)
    signal.signal(signal.SIGINT, _request_shutdown)

    sys.stderr.write(f"[ivaldi-py] Listening on {host}:{port}\n")
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
