"""API routes for Goal Planning Sessions: intake, team setup, multi-agent run, MCDA, and roadmap."""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from database import get_db
from db_models import GoalSessionRecord, GremlinRecord
from gremlins.coordinator import (
    generate_plan_roadmap,
    run_follow_up_questioning,
    run_goal_intake,
    run_multi_agent_analysis,
)
from gremlins.mcda import DEFAULT_MCDA_WEIGHTS, rank_plans_mcda
from gremlins.schemas import (
    FollowUpQuestionsRequest,
    MCDAWeightsRequest,
    RoadmapGenerateRequest,
    SessionIntakeRequest,
    SessionRenameRequest,
    SessionUpdateSetupRequest,
    TaskToggleRequest,
)
from llm_client import DEFAULT_MODEL, GeminiProvider
from middleware.guardrails import enforce_team_limits, validate_gremlin_config
from middleware.tracer import get_request_traces, record_trace, session_id_var

router = APIRouter(prefix="/api/sessions", tags=["sessions"])
provider = GeminiProvider()


def _serialize_session(row: GoalSessionRecord) -> dict[str, Any]:
    roadmap = row.roadmap
    progress_pct = 0
    if roadmap and roadmap.get("tasks"):
        tasks = roadmap["tasks"]
        done_count = sum(1 for t in tasks if t.get("done"))
        progress_pct = int(round((done_count / len(tasks)) * 100))

    return {
        "id": row.id,
        "goal_text": row.goal_text,
        "status": row.status,
        "model_name": row.model_name,
        "context_questions": row.context_questions or [],
        "context_answers": row.context_answers or {},
        "specificity_assessment": row.specificity_assessment or {},
        "inferred_needs": row.inferred_needs or [],
        "assumptions": row.assumptions or [],
        "team_selection": row.team_selection or {},
        "agent_results": row.agent_results or [],
        "plans": row.plans or [],
        "mcda_weights": row.mcda_weights or dict(DEFAULT_MCDA_WEIGHTS),
        "ranking_metadata": row.ranking_metadata or {},
        "selected_plan_id": row.selected_plan_id,
        "roadmap": roadmap,
        "roadmap_progress_pct": progress_pct,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "updated_at": row.updated_at.isoformat() if row.updated_at else None,
    }


def _load_gremlin_library(db: Session) -> list[dict[str, Any]]:
    rows = db.scalars(select(GremlinRecord)).all()
    return [
        {
            "id": r.id,
            "slug": r.slug,
            "name": r.name,
            "role": r.role,
            "personality_traits": r.personality_traits or [],
            "focus_criteria": r.focus_criteria or [],
            "extra_instructions": r.extra_instructions or "",
            "source": r.source,
            "is_active": r.is_active,
        }
        for r in rows
    ]


@router.get("")
def list_sessions(db: Session = Depends(get_db)) -> dict[str, Any]:
    """List recent goal planning sessions."""
    rows = db.scalars(
        select(GoalSessionRecord).order_by(GoalSessionRecord.updated_at.desc()).limit(20)
    ).all()
    return {
        "sessions": [
            {
                "id": r.id,
                "goal_text": r.goal_text,
                "status": r.status,
                "selected_plan_id": r.selected_plan_id,
                "created_at": r.created_at.isoformat() if r.created_at else None,
                "updated_at": r.updated_at.isoformat() if r.updated_at else None,
            }
            for r in rows
        ]
    }


@router.get("/{session_id}")
def get_session(session_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Fetch a goal session by ID."""
    row = db.get(GoalSessionRecord, session_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Session not found.")
    return {"session": _serialize_session(row)}


@router.patch("/{session_id}")
def rename_session(
    session_id: str,
    payload: SessionRenameRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Rename an existing goal planning session."""
    row = db.get(GoalSessionRecord, session_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Session not found.")
    cleaned = payload.goal_text.strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="Session title cannot be empty.")
    row.goal_text = cleaned
    db.commit()
    db.refresh(row)
    return {"session": _serialize_session(row)}


@router.delete("/{session_id}")
def delete_session(session_id: str, db: Session = Depends(get_db)) -> dict[str, Any]:
    """Delete a goal planning session from recents."""
    row = db.get(GoalSessionRecord, session_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Session not found.")
    db.delete(row)
    db.commit()
    return {"deleted": True, "id": session_id}


@router.post("/intake", status_code=201)
async def create_session_intake(
    payload: SessionIntakeRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Step 1: Run Main Gremlin Context Discovery & Gremlin Identifier for a new goal."""
    session_id = f"sess-{uuid.uuid4().hex[:10]}"
    token = session_id_var.set(session_id)
    chosen_model = payload.model or DEFAULT_MODEL

    try:
        available = _load_gremlin_library(db)
        intake = await run_goal_intake(
            goal_text=payload.goal_text.strip(),
            available_gremlins=available,
            provider=provider,
            model=chosen_model,
        )

        row = GoalSessionRecord(
            id=session_id,
            goal_text=payload.goal_text.strip(),
            status="team_ready",
            model_name=chosen_model,
            context_questions=intake["context_questions"],
            context_answers={},
            specificity_assessment=intake["specificity_assessment"],
            inferred_needs=intake["inferred_needs"],
            assumptions=intake["assumptions"],
            team_selection=intake["team_selection"],
            mcda_weights=dict(DEFAULT_MCDA_WEIGHTS),
        )
        db.add(row)
        db.commit()
        db.refresh(row)

        return {
            "session": _serialize_session(row),
            "domain_summary": intake.get("domain_summary", ""),
            "traces": get_request_traces(),
        }
    except (RuntimeError, httpx.HTTPError, TimeoutError) as exc:
        raise HTTPException(
            status_code=503,
            detail=f"LLM provider temporarily unavailable or rate-limited: {exc}",
        ) from exc
    finally:
        session_id_var.reset(token)


def _apply_setup_updates(
    row: GoalSessionRecord,
    *,
    context_answers: dict[str, Any],
    assumptions: list[str],
    raw_team: list[dict[str, Any]] | None,
    db: Session,
) -> list[str]:
    """Validate team updates, optionally persist auto-generated Gremlins, and update session setup."""
    notes: list[str] = []
    if raw_team is not None:
        validated_team, notes = enforce_team_limits(raw_team)
        existing_lib = _load_gremlin_library(db)
        for member in validated_team:
            if member.get("save_to_library") and not member.get("gremlin_id"):
                verdict = validate_gremlin_config(
                    name=member["name"],
                    role=member["role"],
                    personality_traits=member.get("personality_traits"),
                    focus_criteria=member.get("focus_criteria"),
                    extra_instructions=member.get("extra_instructions", ""),
                    existing_gremlins=existing_lib,
                )
                if verdict.allowed:
                    new_id = f"usr-{uuid.uuid4().hex[:10]}"
                    slug = f"{member['slug']}-{uuid.uuid4().hex[:4]}"
                    saved = GremlinRecord(
                        id=new_id,
                        slug=slug,
                        name=verdict.sanitized["name"],
                        role=verdict.sanitized["role"],
                        description="Saved from dynamic goal team.",
                        personality_traits=verdict.sanitized["personality_traits"],
                        focus_criteria=verdict.sanitized["focus_criteria"],
                        extra_instructions=verdict.sanitized["extra_instructions"],
                        source="user",
                        is_active=True,
                        is_locked_role=False,
                    )
                    db.add(saved)
                    member["gremlin_id"] = new_id
                    member["source"] = "user"
                    member["save_to_library"] = False
                    existing_lib.append({"id": new_id, **verdict.sanitized})

        team_sel = dict(row.team_selection or {})
        team_sel["members"] = validated_team
        team_sel["guardrail_notes"] = notes
        row.team_selection = team_sel

    row.context_answers = context_answers
    row.assumptions = [a.strip() for a in assumptions if str(a).strip()]
    return notes


@router.put("/{session_id}/setup")
def update_session_setup(
    session_id: str,
    payload: SessionUpdateSetupRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Step 2: Save context answers, edited assumptions, and reviewed Gremlin team."""
    row = db.get(GoalSessionRecord, session_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Session not found.")

    token = session_id_var.set(session_id)
    try:
        notes = _apply_setup_updates(
            row,
            context_answers=payload.context_answers,
            assumptions=payload.assumptions,
            raw_team=[m.model_dump() for m in payload.team],
            db=db,
        )
        db.commit()
        db.refresh(row)

        return {
            "session": _serialize_session(row),
            "guardrail_notes": notes,
            "traces": get_request_traces(),
        }
    finally:
        session_id_var.reset(token)


@router.post("/{session_id}/questions")
async def generate_follow_up_questions(
    session_id: str,
    payload: FollowUpQuestionsRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Run Gremlin back-questioning: check goal specificity with answers and ask targeted follow-ups."""
    row = db.get(GoalSessionRecord, session_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Session not found.")

    token = session_id_var.set(session_id)
    try:
        _apply_setup_updates(
            row,
            context_answers=payload.context_answers,
            assumptions=payload.assumptions,
            raw_team=[m.model_dump() for m in payload.team] if payload.team is not None else None,
            db=db,
        )

        team_members = (row.team_selection or {}).get("members", [])
        followup = await run_follow_up_questioning(
            goal_text=row.goal_text,
            existing_questions=row.context_questions or [],
            context_answers=row.context_answers or {},
            assumptions=row.assumptions or [],
            inferred_needs=row.inferred_needs or [],
            team_members=team_members,
            target_gremlin_slugs=payload.target_gremlin_slugs,
            provider=provider,
            model=row.model_name,
            mode=payload.mode,
        )

        prev_assessment = dict(row.specificity_assessment or {})
        merged_assessment = {**prev_assessment, **followup["specificity_assessment"]}
        row.context_questions = followup["all_questions"]
        row.specificity_assessment = merged_assessment
        row.assumptions = followup["updated_assumptions"]
        row.inferred_needs = followup["inferred_needs"]

        db.commit()
        db.refresh(row)

        return {
            "session": _serialize_session(row),
            "new_questions": followup["new_questions"],
            "traces": get_request_traces(),
        }
    except (RuntimeError, httpx.HTTPError, TimeoutError) as exc:
        raise HTTPException(
            status_code=503,
            detail=f"LLM provider temporarily unavailable or rate-limited: {exc}",
        ) from exc
    finally:
        session_id_var.reset(token)


@router.post("/{session_id}/analyze")
async def analyze_session_goal(
    session_id: str,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Step 3: Run enabled Gremlins in parallel, synthesize Plans A/B/C, and rank via MCDA+TOPSIS."""
    row = db.get(GoalSessionRecord, session_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Session not found.")

    token = session_id_var.set(session_id)
    try:
        team_members = (row.team_selection or {}).get("members", [])
        result = await run_multi_agent_analysis(
            goal_text=row.goal_text,
            context_answers=row.context_answers or {},
            assumptions=row.assumptions or [],
            inferred_needs=row.inferred_needs or [],
            team_members=team_members,
            mcda_weights=row.mcda_weights or dict(DEFAULT_MCDA_WEIGHTS),
            provider=provider,
            model=row.model_name,
        )

        # Increment usage counters for library Gremlins used in this run.
        for member in result["team_members"]:
            if member.get("enabled") and member.get("gremlin_id"):
                g_row = db.get(GremlinRecord, member["gremlin_id"])
                if g_row is not None:
                    g_row.usage_count = (g_row.usage_count or 0) + 1

        team_sel = dict(row.team_selection or {})
        team_sel["members"] = result["team_members"]
        team_sel["guardrail_notes"] = result["guardrail_notes"]
        row.team_selection = team_sel
        row.agent_results = result["agent_results"]
        row.plans = result["plans"]
        row.ranking_metadata = result["ranking_metadata"]
        row.status = "plans_ready"

        db.commit()
        db.refresh(row)

        return {
            "session": _serialize_session(row),
            "coordinator_note": result.get("coordinator_note", ""),
            "traces": get_request_traces(),
        }
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (RuntimeError, httpx.HTTPError, TimeoutError) as exc:
        raise HTTPException(
            status_code=503,
            detail=f"LLM provider temporarily unavailable or rate-limited: {exc}",
        ) from exc
    finally:
        session_id_var.reset(token)


@router.post("/{session_id}/rank")
def rerank_session_plans(
    session_id: str,
    payload: MCDAWeightsRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Recalculate MCDA + TOPSIS plan rankings deterministically when user adjusts weight sliders."""
    row = db.get(GoalSessionRecord, session_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Session not found.")
    if not row.plans:
        raise HTTPException(status_code=400, detail="No plans to rank yet. Run analysis first.")

    token = session_id_var.set(session_id)
    try:
        weights_dict = payload.model_dump()
        ranked_plans, ranking_meta = rank_plans_mcda(row.plans, weights_dict)
        row.plans = ranked_plans
        row.mcda_weights = ranking_meta["weights"]
        row.ranking_metadata = ranking_meta
        db.commit()
        db.refresh(row)

        record_trace(
            stage="mcda_ranking",
            actor="MCDA Interactive Recalculation",
            status="ok",
            details={
                "weights": ranking_meta["weights"],
                "top_choice_stable": ranking_meta.get("top_choice_stable"),
            },
        )
        return {
            "session": _serialize_session(row),
            "traces": get_request_traces(),
        }
    finally:
        session_id_var.reset(token)


@router.post("/{session_id}/roadmap")
async def build_session_roadmap(
    session_id: str,
    payload: RoadmapGenerateRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Step 4: Generate a structured, trackable roadmap for the user's selected plan."""
    row = db.get(GoalSessionRecord, session_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Session not found.")

    chosen = next((p for p in (row.plans or []) if p.get("id") == payload.plan_id), None)
    if chosen is None:
        raise HTTPException(status_code=404, detail="Selected plan not found in session.")

    token = session_id_var.set(session_id)
    try:
        roadmap = await generate_plan_roadmap(
            goal_text=row.goal_text,
            chosen_plan=chosen,
            context_answers=row.context_answers or {},
            assumptions=row.assumptions or [],
            provider=provider,
            model=row.model_name,
            goal_category=(row.ranking_metadata or {}).get("goal_category", "general"),
        )
        row.selected_plan_id = payload.plan_id
        row.roadmap = roadmap
        row.status = "roadmap_ready"
        db.commit()
        db.refresh(row)

        return {
            "session": _serialize_session(row),
            "traces": get_request_traces(),
        }
    except (RuntimeError, httpx.HTTPError, TimeoutError) as exc:
        raise HTTPException(
            status_code=503,
            detail=f"LLM provider temporarily unavailable or rate-limited: {exc}",
        ) from exc
    finally:
        session_id_var.reset(token)


@router.patch("/{session_id}/roadmap/tasks/{task_id}")
def toggle_roadmap_task(
    session_id: str,
    task_id: str,
    payload: TaskToggleRequest,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Mark a roadmap task done/undone and return updated session progress."""
    row = db.get(GoalSessionRecord, session_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Session not found.")
    if not row.roadmap or not row.roadmap.get("tasks"):
        raise HTTPException(status_code=400, detail="Roadmap has not been generated yet.")

    roadmap = dict(row.roadmap)
    updated_tasks = []
    found = False
    for task in roadmap["tasks"]:
        t = dict(task)
        if t.get("id") == task_id:
            t["done"] = payload.done
            found = True
        updated_tasks.append(t)

    if not found:
        raise HTTPException(status_code=404, detail=f"Task '{task_id}' not found.")

    roadmap["tasks"] = updated_tasks
    row.roadmap = roadmap
    db.commit()
    db.refresh(row)
    return {"session": _serialize_session(row)}
