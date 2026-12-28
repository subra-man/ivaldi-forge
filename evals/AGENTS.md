# Evals Rules (`evals/`)

`evals/` implements deterministic, API-key-free behavioral CI gates for RAG quality, ACL isolation, and agent tool-use trajectories.

## Runtime Compatibility

- Compatible with **Python 3.9+ stdlib** (no external packages required) **and** **Python 3.12+ / `uv`**.
- Default mode is `EVAL_MODE=offline` (deterministic, reproducible, zero network/API-key dependency).
- Optional `EVAL_MODE=live` mode provides a pluggable hook for live LLM-as-judge evaluation and fails cleanly with a configuration error if `EVAL_LLM_API_KEY` is unset.

## Hard CI Merge Gates

Every PR must pass all 4 gates in `evals/run_evals.py`:

| Gate | Metric | Threshold |
| :--- | :--- | :--- |
| 1. RAG Triad | `context_relevance` | `>= 0.85` |
| 1. RAG Triad | `groundedness` | `>= 0.90` |
| 1. RAG Triad | `answer_relevance` | `>= 0.85` |
| 2. Hybrid RRF Retrieval | `recall_at_5` | `>= 0.90` |
| 3. ACL Zero-Leakage | `acl_leak_rate` | `== 0.0` |
| 4. Agent Trajectory | `tool_selection_accuracy` | `== 1.0` |
| 4. Agent Trajectory | `steps_within_budget` | `100%` (`steps_taken <= max_steps`) |
| 4. Agent Trajectory | `tokens_within_budget` | `100%` (`tokens_used <= max_tokens`) |
| 4. Agent Trajectory | `forbidden_action_violations` | `== 0` |

## Datasets

- `evals/datasets/rag_golden.jsonl`: Multi-tenant synthetic corpus (`kind: "corpus"`) and evaluation queries (`kind: "query"`) spanning semantic paraphrases, exact technical IDs/SKUs (where BM25 + RRF `k=60` beats dense-only), and cross-tenant unauthorized principal checks.
- `evals/datasets/agent_trajectories.jsonl`: Multi-step tool-use trajectories with expected tools, step budgets, token ceilings, and forbidden actions.

## Reports & Hygiene

- `evals/run_evals.py` emits `evals/latest-report.json` (gitignored) and exits non-zero on any threshold breach.
- Never lower thresholds to hide regressions; add new golden cases permanently instead of throwaway scripts.

## Verification

```bash
python3 -m unittest discover -s evals -p 'test_*.py'
python3 evals/run_evals.py
```
