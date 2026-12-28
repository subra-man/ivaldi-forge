"""Pure W3C Trace Context (traceparent) helpers."""

from __future__ import annotations

import re
import secrets
from typing import Optional

TRACEPARENT_RE = re.compile(
    r"^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$"
)
ZERO_TRACE_ID = "0" * 32
ZERO_SPAN_ID = "0" * 16


def generate_span_id() -> str:
    """Return a non-zero 16-hex-character W3C span ID."""
    span_id = secrets.token_hex(8)
    while span_id == ZERO_SPAN_ID:
        span_id = secrets.token_hex(8)
    return span_id


def generate_trace_id() -> str:
    """Return a non-zero 32-hex-character W3C trace ID."""
    trace_id = secrets.token_hex(16)
    while trace_id == ZERO_TRACE_ID:
        trace_id = secrets.token_hex(16)
    return trace_id


def is_valid_traceparent(value: Optional[str]) -> bool:
    """Validate a W3C traceparent header string."""
    if not value:
        return False
    match = TRACEPARENT_RE.match(value.strip().lower())
    if not match:
        return False
    version, trace_id, span_id, _flags = match.groups()
    if version == "ff":
        return False
    return trace_id != ZERO_TRACE_ID and span_id != ZERO_SPAN_ID


def ensure_traceparent(value: Optional[str]) -> str:
    """Return a normalized valid W3C traceparent, generating a new one if absent/invalid."""
    if value and is_valid_traceparent(value):
        return value.strip().lower()
    return f"00-{generate_trace_id()}-{generate_span_id()}-01"


def child_traceparent(parent_traceparent: str, span_id: Optional[str] = None) -> str:
    """Derive a child traceparent preserving trace_id and flags from parent."""
    normalized = ensure_traceparent(parent_traceparent)
    version, trace_id, _parent_span_id, flags = normalized.split("-")
    return f"{version}-{trace_id}-{span_id or generate_span_id()}-{flags}"
