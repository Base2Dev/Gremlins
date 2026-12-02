"""Correlation-aware middleware event tracer backed by SQLite/PostgreSQL."""

from __future__ import annotations

from contextvars import ContextVar
from datetime import datetime, timezone
from typing import Any

from database import SessionLocal
from db_models import MiddlewareTraceRecord

request_id_var: ContextVar[str] = ContextVar("request_id", default="system")
session_id_var: ContextVar[str | None] = ContextVar("session_id", default=None)
_request_traces_var: ContextVar[list[dict[str, Any]] | None] = ContextVar(
    "request_traces", default=None
)


def get_request_id() -> str:
    return request_id_var.get()


def init_request_traces() -> list[dict[str, Any]]:
    buf: list[dict[str, Any]] = []
    _request_traces_var.set(buf)
    return buf


def get_request_traces() -> list[dict[str, Any]]:
    buf = _request_traces_var.get()
    return list(buf) if buf is not None else []


def clear_request_traces() -> None:
    _request_traces_var.set(None)


def record_trace(
    *,
    stage: str,
    actor: str,
    status: str = "ok",
    latency_ms: int = 0,
    details: dict[str, Any] | None = None,
    session_id: str | None = None,
    persist: bool = True,
) -> dict[str, Any]:
    """Record a middleware event to the per-request buffer and database."""
    req_id = request_id_var.get()
    sess_id = session_id if session_id is not None else session_id_var.get()
    payload = details or {}
    now = datetime.now(timezone.utc)

    entry = {
        "request_id": req_id,
        "session_id": sess_id,
        "stage": stage,
        "actor": actor,
        "status": status,
        "latency_ms": latency_ms,
        "details": payload,
        "created_at": now.isoformat(),
    }

    buf = _request_traces_var.get()
    if buf is not None:
        buf.append(entry)

    if persist:
        db = SessionLocal()
        try:
            row = MiddlewareTraceRecord(
                request_id=req_id,
                session_id=sess_id,
                stage=stage,
                actor=actor,
                status=status,
                latency_ms=latency_ms,
                details=payload,
                created_at=now,
            )
            db.add(row)
            db.commit()
        except Exception:
            db.rollback()
        finally:
            db.close()

    return entry
