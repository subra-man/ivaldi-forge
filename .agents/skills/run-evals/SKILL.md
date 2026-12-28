---
name: run-evals
description: Run and extend deterministic offline Hybrid RAG, ACL zero-leakage, and agent trajectory evaluations.
---

# Run Evals

Ivaldi Forge enforces four hard CI merge gates in `evals/run_evals.py`.

## Commands
```bash
# Run eval unit tests + deterministic offline CI gates
python3 -m unittest discover -s evals -p 'test_*.py'
python3 evals/run_evals.py

# Optional live mode (requires provider API credentials in runtime env)
EVAL_MODE=live python3 evals/run_evals.py
```

## Mandatory Thresholds (Never Weaken)
1. **RAG Triad**:
   - `context_relevance >= 0.85`
   - `groundedness >= 0.90`
   - `answer_relevance >= 0.85`
2. **Hybrid RRF**: `Recall@5 >= 0.90` (Dense + BM25, `k=60`)
3. **ACL Zero-Leakage**: `acl_leak_rate == 0.0` (unauthorized docs must NEVER enter ranked results)
4. **Agent Trajectory**: `tool_selection_accuracy == 1.0`, `steps_taken <= max_steps`, token ceiling respected

## Adding Golden Cases
- **RAG (`evals/datasets/rag_golden.jsonl`)**: Add semantic paraphrases, exact technical IDs/SKUs (where BM25 outperforms dense-only), and cross-tenant negative principal checks.
- **Trajectories (`evals/datasets/agent_trajectories.jsonl`)**: Specify expected tools, `max_steps`, `max_tokens`, and forbidden actions.
- Inspect `evals/latest-report.json` (gitignored) for per-case failure details.
