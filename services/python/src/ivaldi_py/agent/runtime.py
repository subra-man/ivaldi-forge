"""Bounded Agent Runtime executing schema-validated MCP tools with checkpoints and gen_ai.* spans."""

from __future__ import annotations

import uuid
from typing import Any, Dict, List, Optional

from ivaldi_py.domain.models import (
    AgentTrajectory,
    SpanRecord,
    ToolCallRecord,
    utc_now_iso,
)
from ivaldi_py.domain.tracing import child_traceparent, ensure_traceparent, generate_span_id
from ivaldi_py.ports.interfaces import (
    CheckpointStorePort,
    McpToolRegistryPort,
    ModelGatewayPort,
)


class BoundedAgentRuntime:
    """Executes a bounded max_steps reasoning loop with checkpointing and OTel gen_ai.* spans."""

    def __init__(
        self,
        model_gateway: ModelGatewayPort,
        tool_registry: McpToolRegistryPort,
        checkpoint_store: CheckpointStorePort,
        default_max_steps: int = 5,
    ) -> None:
        self._model_gateway = model_gateway
        self._tool_registry = tool_registry
        self._checkpoint_store = checkpoint_store
        self._default_max_steps = max(1, default_max_steps)

    def run(
        self,
        goal: str,
        max_steps: Optional[int] = None,
        traceparent: Optional[str] = None,
        checkpoint_id: Optional[str] = None,
    ) -> AgentTrajectory:
        """Run or resume a bounded agent trajectory."""
        bounded_steps = self._default_max_steps if max_steps is None else int(max_steps)
        if bounded_steps < 1:
            raise ValueError("max_steps must be >= 1")

        active_traceparent = ensure_traceparent(traceparent)
        active_checkpoint_id = checkpoint_id or str(uuid.uuid4())
        existing = self._checkpoint_store.load(active_checkpoint_id)

        if existing:
            run_id = existing["run_id"]
            history: List[Dict[str, Any]] = list(existing.get("history", []))
            tool_calls = [ToolCallRecord(**rec) for rec in existing.get("tool_calls", [])]
            start_step = int(existing.get("steps_executed", 0)) + 1
        else:
            run_id = str(uuid.uuid4())
            history = [{"role": "user", "content": goal}]
            tool_calls = []
            start_step = 1

        spans: List[SpanRecord] = []
        available_tools = [tool.name for tool in self._tool_registry.list_tools()]
        status = "max_steps_reached"
        final_answer = f"Stopped after reaching max_steps={bounded_steps}."
        steps_executed = start_step - 1

        for step in range(start_step, bounded_steps + 1):
            steps_executed = step
            chat_start = utc_now_iso()
            decision = self._model_gateway.decide_next_step(
                goal=goal,
                history=history,
                available_tools=available_tools,
                step=step,
                max_steps=bounded_steps,
            )
            chat_end = utc_now_iso()
            usage = decision.get("usage", {})
            chat_span_id = generate_span_id()
            spans.append(
                SpanRecord(
                    traceparent=child_traceparent(active_traceparent, chat_span_id),
                    span_id=chat_span_id,
                    name=f"gen_ai.chat.step_{step}",
                    start_time=chat_start,
                    end_time=chat_end,
                    attributes={
                        "gen_ai.operation.name": "chat",
                        "gen_ai.request.model": self._model_gateway.model_name,
                        "gen_ai.usage.input_tokens": int(usage.get("input_tokens", 0)),
                        "gen_ai.usage.output_tokens": int(usage.get("output_tokens", 0)),
                        "ivaldi.agent.step": step,
                    },
                )
            )

            action = decision.get("action")
            if action == "final_answer":
                final_answer = str(decision.get("content", ""))
                history.append({"role": "assistant", "content": final_answer})
                status = "completed"
                self._save_checkpoint(
                    checkpoint_id=active_checkpoint_id,
                    run_id=run_id,
                    goal=goal,
                    status=status,
                    steps_executed=steps_executed,
                    max_steps=bounded_steps,
                    history=history,
                    tool_calls=tool_calls,
                    traceparent=active_traceparent,
                    final_answer=final_answer,
                )
                break

            if action == "tool_call":
                tool_name = str(decision.get("tool_name", ""))
                arguments = decision.get("arguments", {})
                tool_start = utc_now_iso()
                error: Optional[str] = None
                result: Any = None
                try:
                    result = self._tool_registry.execute(tool_name, arguments)
                except Exception as exc:  # noqa: BLE001
                    error = f"{type(exc).__name__}: {exc}"
                tool_end = utc_now_iso()
                tool_span_id = generate_span_id()
                spans.append(
                    SpanRecord(
                        traceparent=child_traceparent(active_traceparent, tool_span_id),
                        span_id=tool_span_id,
                        name=f"gen_ai.execute_tool.{tool_name}",
                        start_time=tool_start,
                        end_time=tool_end,
                        attributes={
                            "gen_ai.operation.name": "execute_tool",
                            "gen_ai.request.model": self._model_gateway.model_name,
                            "gen_ai.usage.input_tokens": int(usage.get("input_tokens", 0)),
                            "gen_ai.usage.output_tokens": int(usage.get("output_tokens", 0)),
                            "gen_ai.tool.name": tool_name,
                            "ivaldi.tool.error": error or "",
                        },
                    )
                )
                record = ToolCallRecord(
                    step=step,
                    tool_name=tool_name,
                    arguments=dict(arguments) if isinstance(arguments, dict) else {},
                    result=result,
                    error=error,
                )
                tool_calls.append(record)
                history.append(
                    {
                        "role": "tool",
                        "tool_name": tool_name,
                        "result": result if error is None else {"error": error},
                    }
                )
            else:
                final_answer = f"Terminated on unknown action '{action}' at step {step}."
                status = "error"
                self._save_checkpoint(
                    checkpoint_id=active_checkpoint_id,
                    run_id=run_id,
                    goal=goal,
                    status=status,
                    steps_executed=steps_executed,
                    max_steps=bounded_steps,
                    history=history,
                    tool_calls=tool_calls,
                    traceparent=active_traceparent,
                    final_answer=final_answer,
                )
                break

            self._save_checkpoint(
                checkpoint_id=active_checkpoint_id,
                run_id=run_id,
                goal=goal,
                status="in_progress" if step < bounded_steps else status,
                steps_executed=steps_executed,
                max_steps=bounded_steps,
                history=history,
                tool_calls=tool_calls,
                traceparent=active_traceparent,
                final_answer=final_answer,
            )

        return AgentTrajectory(
            run_id=run_id,
            goal=goal,
            status=status,
            final_answer=final_answer,
            steps_executed=steps_executed,
            max_steps=bounded_steps,
            tool_calls=tuple(tool_calls),
            spans=tuple(spans),
            traceparent=active_traceparent,
            checkpoint_id=active_checkpoint_id,
        )

    def _save_checkpoint(
        self,
        checkpoint_id: str,
        run_id: str,
        goal: str,
        status: str,
        steps_executed: int,
        max_steps: int,
        history: List[Dict[str, Any]],
        tool_calls: List[ToolCallRecord],
        traceparent: str,
        final_answer: str,
    ) -> None:
        self._checkpoint_store.save(
            checkpoint_id,
            {
                "run_id": run_id,
                "goal": goal,
                "status": status,
                "steps_executed": steps_executed,
                "max_steps": max_steps,
                "history": history,
                "tool_calls": [
                    {
                        "step": tc.step,
                        "tool_name": tc.tool_name,
                        "arguments": tc.arguments,
                        "result": tc.result,
                        "error": tc.error,
                    }
                    for tc in tool_calls
                ],
                "traceparent": traceparent,
                "final_answer": final_answer,
            },
        )
