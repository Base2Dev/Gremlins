"""API routes for the Gremlin Library and User-Defined Gremlin Maker."""

from __future__ import annotations

import re
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from database import get_db
from db_models import GremlinRecord
from gremlins.runner import run_gremlin_agent
from gremlins.schemas import GremlinCreateRequest, GremlinTestRequest, GremlinUpdateRequest
from llm_client import GeminiProvider
from middleware.guardrails import validate_gremlin_config
from middleware.tracer import get_request_traces

router = APIRouter(prefix="/api/gremlins", tags=["gremlins"])
provider = GeminiProvider()


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or f"gremlin-{uuid.uuid4().hex[:6]}"


def _serialize_gremlin(row: GremlinRecord) -> dict[str, Any]:
    return {
        "id": row.id,
        "slug": row.slug,
        "name": row.name,
        "role": row.role,
        "description": row.description,
        "personality_traits": row.personality_traits or [],
        "focus_criteria": row.focus_criteria or [],
        "extra_instructions": row.extra_instructions or "",
        "source": row.source,
        "is_active": row.is_active,
        "is_locked_role": row.is_locked_role,
        "usage_count": row.usage_count,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _existing_dicts(db: Session) -> list[dict[str, Any]]:
    rows = db.scalars(select(GremlinRecord)).all()
    return [_serialize_gremlin(r) for r in rows]


@router.get("")
def list_gremlins(db: Session = Depends(get_db)) -> dict[str, Any]:
    """Return all default, system-saved, and user-created Gremlins."""
    rows = db.scalars(
        select(GremlinRecord).order_by(GremlinRecord.source.asc(), GremlinRecord.created_at.asc())
    ).all()
    return {"gremlins": [_serialize_gremlin(r) for r in rows]}


@router.post("/validate")
def validate_gremlin_preview(
    payload: GremlinCreateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Run guardrail validation on a draft Gremlin without persisting it."""
    verdict = validate_gremlin_config(
        name=payload.name,
        role=payload.role,
        personality_traits=payload.personality_traits,
        focus_criteria=payload.focus_criteria,
        extra_instructions=payload.extra_instructions,
        existing_gremlins=_existing_dicts(db),
        trace=False,
    )
    return {
        "allowed": verdict.allowed,
        "errors": verdict.errors,
        "warnings": verdict.warnings,
        "sanitized": verdict.sanitized,
    }


@router.post("", status_code=201)
def create_gremlin(
    payload: GremlinCreateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Create and persist a new user-defined Gremlin after passing guardrail middleware."""
    existing = _existing_dicts(db)
    verdict = validate_gremlin_config(
        name=payload.name,
        role=payload.role,
        personality_traits=payload.personality_traits,
        focus_criteria=payload.focus_criteria,
        extra_instructions=payload.extra_instructions,
        existing_gremlins=existing,
    )
    if not verdict.allowed:
        raise HTTPException(
            status_code=400,
            detail=" ".join(verdict.errors),
        )

    sanitized = verdict.sanitized
    base_slug = _slugify(sanitized["name"])
    slug = base_slug
    if db.scalars(select(GremlinRecord).where(GremlinRecord.slug == slug)).first() is not None:
        slug = f"{base_slug}-{uuid.uuid4().hex[:4]}"

    row = GremlinRecord(
        id=f"usr-{uuid.uuid4().hex[:10]}",
        slug=slug,
        name=sanitized["name"],
        role=sanitized["role"],
        description=payload.description.strip(),
        personality_traits=sanitized["personality_traits"],
        focus_criteria=sanitized["focus_criteria"],
        extra_instructions=sanitized["extra_instructions"],
        source="user",
        is_active=payload.is_active,
        is_locked_role=False,
    )
    db.add(row)
    db.commit()
    db.refresh(row)

    return {
        "gremlin": _serialize_gremlin(row),
        "warnings": verdict.warnings,
        "traces": get_request_traces(),
    }


@router.patch("/{gremlin_id}")
def update_gremlin(
    gremlin_id: str,
    payload: GremlinUpdateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Update an existing Gremlin configuration (respecting locked default roles)."""
    row = db.get(GremlinRecord, gremlin_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Gremlin not found.")

    next_name = payload.name if payload.name is not None else row.name
    next_role = row.role if row.is_locked_role else (payload.role if payload.role is not None else row.role)
    next_traits = (
        payload.personality_traits
        if payload.personality_traits is not None
        else (row.personality_traits or ["analytical"])
    )
    next_criteria = (
        payload.focus_criteria
        if payload.focus_criteria is not None
        else (row.focus_criteria or ["feasibility"])
    )
    next_extra = (
        payload.extra_instructions
        if payload.extra_instructions is not None
        else (row.extra_instructions or "")
    )

    verdict = validate_gremlin_config(
        name=next_name,
        role=next_role,
        personality_traits=next_traits,
        focus_criteria=next_criteria,
        extra_instructions=next_extra,
        existing_gremlins=_existing_dicts(db),
        exclude_id=gremlin_id,
    )
    if not verdict.allowed:
        raise HTTPException(status_code=400, detail=" ".join(verdict.errors))

    sanitized = verdict.sanitized
    if not row.is_locked_role:
        row.name = sanitized["name"]
        row.role = sanitized["role"]
    if payload.description is not None:
        row.description = payload.description.strip()
    row.personality_traits = sanitized["personality_traits"]
    row.focus_criteria = sanitized["focus_criteria"]
    row.extra_instructions = sanitized["extra_instructions"]
    if payload.is_active is not None:
        row.is_active = payload.is_active

    db.commit()
    db.refresh(row)

    return {
        "gremlin": _serialize_gremlin(row),
        "warnings": verdict.warnings,
        "traces": get_request_traces(),
    }


@router.delete("/{gremlin_id}")
def delete_gremlin(gremlin_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Delete a user-created Gremlin (built-in defaults cannot be deleted)."""
    row = db.get(GremlinRecord, gremlin_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Gremlin not found.")
    if row.source == "default" or row.is_locked_role:
        raise HTTPException(
            status_code=400,
            detail="Default system Gremlins cannot be deleted. You can toggle them off instead.",
        )
    db.delete(row)
    db.commit()
    return {"deleted": gremlin_id}


@router.post("/{gremlin_id}/test")
async def test_single_gremlin(
    gremlin_id: str,
    payload: GremlinTestRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Run a single Gremlin on a sample goal so users can verify custom Gremlin behavior."""
    row = db.get(GremlinRecord, gremlin_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Gremlin not found.")

    cfg = _serialize_gremlin(row)
    result = await run_gremlin_agent(
        gremlin_cfg=cfg,
        goal_text=payload.sample_goal,
        context_answers={},
        assumptions=["Testing Gremlin in isolation on a sample goal."],
        inferred_needs=[],
        provider=provider,
        model=payload.model,
    )
    return {
        "result": result,
        "traces": get_request_traces(),
    }
