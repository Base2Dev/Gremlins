"""API routes for inspecting Middleware & Agent Pipeline execution traces."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from database import get_db
from db_models import MiddlewareTraceRecord

router = APIRouter(prefix="/api/traces", tags=["traces"])


@router.get("")
def list_traces(
    session_id: str | None = Query(default=None),
    stage: str | None = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Return recent middleware audit traces, newest first."""
    stmt = select(MiddlewareTraceRecord).order_by(MiddlewareTraceRecord.id.desc())
    if session_id:
        stmt = stmt.where(MiddlewareTraceRecord.session_id == session_id)
    if stage:
        stmt = stmt.where(MiddlewareTraceRecord.stage == stage)
    rows = db.scalars(stmt.limit(limit)).all()

    return {
        "traces": [
            {
                "id": r.id,
                "request_id": r.request_id,
                "session_id": r.session_id,
                "stage": r.stage,
                "actor": r.actor,
                "status": r.status,
                "latency_ms": r.latency_ms,
                "details": r.details or {},
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in rows
        ]
    }


@router.delete("")
def clear_traces(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Clear stored middleware traces."""
    db.execute(delete(MiddlewareTraceRecord))
    db.commit()
    return {"cleared": True}
