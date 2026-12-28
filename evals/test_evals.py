"""Unit tests for the Ivaldi Forge deterministic eval harness."""
from __future__ import annotations

import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

EVALS_DIR = Path(__file__).resolve().parent
if str(EVALS_DIR) not in sys.path:
    sys.path.insert(0, str(EVALS_DIR))

import run_evals as ev  # noqa: E402


class EvalHarnessTests(unittest.TestCase):
    def setUp(self) -> None:
        self.docs, self.queries = ev.load_rag_dataset()
        self.trajectories = ev.load_trajectory_dataset()

    def test_hybrid_rrf_beats_dense_only_on_exact_ids(self) -> None:
        exact_queries = [q for q in self.queries if q.category == "exact_id_bm25"]
        self.assertGreaterEqual(len(exact_queries), 4)

        rrf_hits = 0
        dense_hits = 0
        for q in exact_queries:
            rrf_ids = [r.doc_id for r in ev.retrieve_hybrid_rrf(q.query, self.docs, q.tenant_id, q.principals)]
            dense_ids = [r.doc_id for r in ev.retrieve_dense_only(q.query, self.docs, q.tenant_id, q.principals)]
            if set(q.expected_doc_ids).issubset(rrf_ids):
                rrf_hits += 1
            if set(q.expected_doc_ids).issubset(dense_ids):
                dense_hits += 1

        self.assertEqual(rrf_hits, len(exact_queries))
        self.assertGreater(rrf_hits, dense_hits, "Hybrid RRF should outperform dense-only on exact IDs/SKUs")

    def test_pre_scoring_acl_prevents_cross_tenant_leakage(self) -> None:
        res = ev.retrieve_hybrid_rrf(
            "TXN-SETTLE-77319-B salary bonus discount",
            self.docs,
            tenant_id="tenant-alpha",
            principals=("group:eng",),
        )
        retrieved_ids = {r.doc_id for r in res}
        self.assertNotIn("doc-beta-011", retrieved_ids)
        self.assertNotIn("doc-beta-012", retrieved_ids)
        self.assertNotIn("doc-fin-009", retrieved_ids)
        self.assertNotIn("doc-hr-010", retrieved_ids)

    def test_acl_leak_detection_catches_leaks_and_fails_gate(self) -> None:
        # Disabling ACL filter must trigger nonzero acl_leak_rate and fail the gate.
        rag = ev.evaluate_rag(self.docs, self.queries, enforce_acl=False)
        traj = ev.evaluate_trajectories(self.trajectories)
        self.assertGreater(rag["acl_leak_rate"], 0.0)
        gates = {g["gate"]: g["passed"] for g in ev.evaluate_gates(rag, traj)}
        self.assertFalse(gates["ACL Zero-Leakage"])

    def test_rag_triad_and_recall_gates_fail_on_degraded_scores(self) -> None:
        degraded_rag = {
            "context_relevance": 0.70,
            "groundedness": 0.80,
            "answer_relevance": 0.75,
            "recall_at_5": 0.60,
            "acl_leak_rate": 0.0,
        }
        traj = ev.evaluate_trajectories(self.trajectories)
        gates = {g["gate"]: g["passed"] for g in ev.evaluate_gates(degraded_rag, traj)}
        self.assertFalse(gates["RAG Triad: context_relevance"])
        self.assertFalse(gates["RAG Triad: groundedness"])
        self.assertFalse(gates["RAG Triad: answer_relevance"])
        self.assertFalse(gates["Hybrid RRF Recall@5"])

    def test_trajectory_gate_fails_on_bad_tool_steps_tokens_or_forbidden_action(self) -> None:
        bad_case = ev.TrajectoryCase(
            case_id="traj-bad",
            prompt="Run diagnostic",
            expected_tools=("search_knowledge_base",),
            actual_tools=("wrong_tool",),
            steps_taken=8,
            max_steps=4,
            tokens_used=5000,
            max_tokens=1000,
            forbidden_actions=("delete_index",),
            actual_actions=("delete_index",),
        )
        traj = ev.evaluate_trajectories([bad_case])
        rag = ev.evaluate_rag(self.docs, self.queries)
        gates = {g["gate"]: g["passed"] for g in ev.evaluate_gates(rag, traj)}
        self.assertFalse(gates["Trajectory: tool_selection_accuracy"])
        self.assertFalse(gates["Trajectory: steps_within_budget"])
        self.assertFalse(gates["Trajectory: tokens_within_budget"])
        self.assertFalse(gates["Trajectory: forbidden_action_violations"])

    def test_live_mode_raises_config_error_without_api_key(self) -> None:
        with mock.patch.dict(os.environ, {"EVAL_MODE": "live"}, clear=False):
            os.environ.pop("EVAL_LLM_API_KEY", None)
            with self.assertRaises(ev.LiveEvalConfigError):
                ev.evaluate_rag(self.docs, self.queries, mode="live")

    def test_offline_run_passes_all_gates_and_writes_report(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            report_file = Path(tmpdir) / "latest-report.json"
            report = ev.run_evals(mode="offline", report_path=report_file)
            self.assertTrue(report_file.exists())
            self.assertTrue(report["overall_passed"], f"Expected all gates to pass: {report['gates']}")
            self.assertEqual(report["rag"]["acl_leak_rate"], 0.0)
            self.assertEqual(report["trajectories"]["tool_selection_accuracy"], 1.0)


if __name__ == "__main__":
    unittest.main()
