"""Unit and HTTP smoke tests for ivaldi-py Hybrid RAG & Bounded Agent Runtime."""

from __future__ import annotations

import json
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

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
from ivaldi_py.api.app import build_agent_card, create_app_state, create_server
from ivaldi_py.domain.models import Principal
from ivaldi_py.domain.tracing import is_valid_traceparent
from ivaldi_py.ports.interfaces import ToolDefinition
from ivaldi_py.rag.pipeline import HybridRagPipeline


class HybridRagTests(unittest.TestCase):
    def setUp(self) -> None:
        self.index = InMemoryHybridIndex()
        self.reranker = HeuristicReranker()
        self.gateway = DeterministicModelGateway()
        self.publisher = InMemoryEventPublisher()
        self.pipeline = HybridRagPipeline(
            index=self.index,
            reranker=self.reranker,
            model_gateway=self.gateway,
            event_publisher=self.publisher,
        )

    def test_zero_acl_leakage(self) -> None:
        self.pipeline.ingest(
            document_id="doc-secret",
            text="# Confidential\n\nSecret latency incident ERR-7777 CANARY-TOP-SECRET-9911 recovery.",
            allowed_principals=["role:security-admin"],
        )
        self.pipeline.ingest(
            document_id="doc-public",
            text="# Public Guide\n\nGeneral latency monitoring overview for teams.",
            allowed_principals=["role:reader"],
        )

        reader = Principal(subject_id="alice", roles=frozenset({"reader"}))
        admin = Principal(subject_id="bob", roles=frozenset({"security-admin"}))

        reader_answer = self.pipeline.query("ERR-7777 latency outage", principal=reader)
        self.assertTrue(
            all(c.document_id != "doc-secret" for c in reader_answer.citations),
            "Unauthorized document leaked into citations",
        )
        self.assertNotIn("CANARY-TOP-SECRET-9911", reader_answer.answer)
        self.assertNotIn("doc-secret", reader_answer.answer)

        admin_answer = self.pipeline.query("ERR-7777 latency outage", principal=admin)
        self.assertIn("doc-secret", [c.document_id for c in admin_answer.citations])
        self.assertIn("CANARY-TOP-SECRET-9911", admin_answer.answer)

    def test_rrf_beats_dense_only_on_exact_id(self) -> None:
        principal = Principal(subject_id="user-1", roles=frozenset({"eng"}))
        self.pipeline.ingest(
            document_id="doc-general",
            text=(
                "# Performance Overview\n\n"
                "Latency outage error incident retry alert timeout performance response "
                "latency fast throughput monitoring runbook debug guide."
            ),
            allowed_principals=["role:eng"],
        )
        self.pipeline.ingest(
            document_id="doc-exact",
            text=(
                "# Runbook\n\n"
                "Reference ticket ERR-4017 describes the database retry procedure."
            ),
            allowed_principals=["role:eng"],
        )
        query = "latency outage error ERR-4017"

        dense_only = self.index.search_dense(query, principal=principal, top_k=5)
        self.assertGreaterEqual(len(dense_only), 1)
        self.assertEqual(dense_only[0].chunk.document_id, "doc-general")

        fused = self.pipeline.retrieve(query, principal=principal, top_k=5)
        self.assertGreaterEqual(len(fused), 1)
        self.assertEqual(fused[0].chunk.document_id, "doc-exact")

    def test_ingestion_emits_cloudevent_with_traceparent(self) -> None:
        traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
        chunks, event = self.pipeline.ingest(
            document_id="doc-events",
            text="# Section One\n\nAlpha paragraph.\n\n# Section Two\n\nBeta paragraph.",
            allowed_principals=["role:eng"],
            traceparent=traceparent,
        )
        self.assertEqual(len(chunks), 2)
        self.assertEqual(len(self.publisher.events), 1)
        self.assertEqual(event.specversion, "1.0")
        self.assertEqual(event.type, "rag.document.ingested.v1")
        self.assertEqual(event.traceparent, traceparent)
        self.assertEqual(event.data["chunk_count"], 2)
        for required_key in (
            "document_id",
            "tenant_id",
            "allowed_principals",
            "chunk_count",
            "embedding_model",
            "ingested_at",
        ):
            self.assertIn(required_key, event.data)


class AgentRuntimeTests(unittest.TestCase):
    def test_bounded_max_steps_and_checkpoint_persistence(self) -> None:
        checkpoints = InMemoryCheckpointStore()
        registry = build_sample_tool_registry()
        looping_gateway = DeterministicModelGateway(force_loop=True)
        runtime = BoundedAgentRuntime(
            model_gateway=looping_gateway,
            tool_registry=registry,
            checkpoint_store=checkpoints,
        )
        trajectory = runtime.run(goal="Loop forever", max_steps=3)
        self.assertEqual(trajectory.status, "max_steps_reached")
        self.assertEqual(trajectory.steps_executed, 3)
        self.assertEqual(len(trajectory.tool_calls), 3)

        saved = checkpoints.load(trajectory.checkpoint_id)
        self.assertIsNotNone(saved)
        assert saved is not None
        self.assertEqual(saved["steps_executed"], 3)
        self.assertEqual(saved["status"], "max_steps_reached")

    def test_otel_gen_ai_spans_emitted(self) -> None:
        checkpoints = InMemoryCheckpointStore()
        registry = build_sample_tool_registry()
        runtime = BoundedAgentRuntime(
            model_gateway=DeterministicModelGateway(),
            tool_registry=registry,
            checkpoint_store=checkpoints,
        )
        traceparent = "00-11111111111111111111111111111111-2222222222222222-01"
        trajectory = runtime.run(goal="Inspect INC-8821 status", max_steps=4, traceparent=traceparent)
        self.assertEqual(trajectory.status, "completed")
        self.assertGreaterEqual(len(trajectory.spans), 3)

        chat_spans = [
            s for s in trajectory.spans if s.attributes.get("gen_ai.operation.name") == "chat"
        ]
        tool_spans = [
            s
            for s in trajectory.spans
            if s.attributes.get("gen_ai.operation.name") == "execute_tool"
        ]
        self.assertGreaterEqual(len(chat_spans), 1)
        self.assertGreaterEqual(len(tool_spans), 1)

        for span in trajectory.spans:
            self.assertIn("gen_ai.operation.name", span.attributes)
            self.assertIn("gen_ai.request.model", span.attributes)
            self.assertIn("gen_ai.usage.input_tokens", span.attributes)
            self.assertIn("gen_ai.usage.output_tokens", span.attributes)
            self.assertTrue(is_valid_traceparent(span.traceparent))
        for tool_span in tool_spans:
            self.assertEqual(tool_span.attributes.get("gen_ai.tool.name"), "echo_lookup")

    def test_mcp_tool_schema_enforces_flat_param_limit(self) -> None:
        registry = InMemoryMcpToolRegistry()
        too_many = {f"p{i}": "string" for i in range(8)}
        with self.assertRaises(ValueError):
            registry.register(
                ToolDefinition(
                    name="oversized_tool",
                    description="Should fail validation",
                    properties=too_many,
                    required=(),
                    handler=lambda args: args,
                )
            )


class HttpApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.state = create_app_state()
        self.server = create_server(host="127.0.0.1", port=0, state=self.state)
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=3)

    def _request(self, method: str, path: str, body=None, headers=None):
        req_headers = dict(headers or {})
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            req_headers["Content-Type"] = "application/json"
        req = Request(f"{self.base_url}{path}", data=data, headers=req_headers, method=method)
        try:
            with urlopen(req, timeout=5) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8")), dict(resp.headers)
        except HTTPError as err:
            return err.code, json.loads(err.read().decode("utf-8")), dict(err.headers)

    def test_health_ready_and_agent_card(self) -> None:
        status, body, headers = self._request("GET", "/health")
        self.assertEqual(status, 200)
        self.assertEqual(body, {"status": "ok"})
        self.assertTrue(is_valid_traceparent(headers.get("traceparent")))

        status, body, _ = self._request("GET", "/ready")
        self.assertEqual(status, 200)
        self.assertEqual(body, {"status": "ready"})

        status, card, _ = self._request("GET", "/.well-known/agent.json")
        self.assertEqual(status, 200)
        for field in ("name", "description", "url", "version", "capabilities", "skills", "authentication"):
            self.assertIn(field, card)
        self.assertEqual(card, build_agent_card(f"http://127.0.0.1:{self.port}"))

    def test_rag_and_agent_endpoints(self) -> None:
        tp = "00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01"
        status, ingest_body, resp_headers = self._request(
            "POST",
            "/v1/rag/ingest",
            body={
                "document_id": "doc-http-1",
                "text": "# Guide\n\nDeployment runbook REF-204 for zero downtime rollout.",
                "allowed_principals": ["role:ops"],
            },
            headers={"traceparent": tp},
        )
        self.assertEqual(status, 202)
        self.assertEqual(resp_headers.get("traceparent"), tp)
        self.assertEqual(ingest_body["event"]["type"], "rag.document.ingested.v1")

        status, denied, _ = self._request(
            "POST",
            "/v1/rag/query",
            body={
                "query": "REF-204 rollout",
                "principal": {"subject_id": "guest", "roles": ["guest"]},
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(denied["candidate_count"], 0)

        status, allowed, _ = self._request(
            "POST",
            "/v1/rag/query",
            body={
                "query": "REF-204 rollout",
                "principal": {"subject_id": "op-1", "roles": ["ops"]},
            },
            headers={"traceparent": tp},
        )
        self.assertEqual(status, 200)
        self.assertEqual(allowed["traceparent"], tp)
        self.assertEqual(allowed["candidate_count"], 1)

        status, agent_body, _ = self._request(
            "POST",
            "/v1/agent/invoke",
            body={"goal": "Verify REF-204 rollout", "max_steps": 4},
            headers={"traceparent": tp},
        )
        self.assertEqual(status, 200)
        self.assertEqual(agent_body["status"], "completed")
        self.assertEqual(agent_body["traceparent"], tp)
        self.assertGreaterEqual(len(agent_body["spans"]), 2)


if __name__ == "__main__":
    unittest.main()
