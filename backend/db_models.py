"""ORM models for Gremlins, goal planning sessions, and middleware traces."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import JSON, Boolean, DateTime, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class GremlinRecord(Base):
    """Saved Gremlin configuration (default, system-generated, or user-created)."""

    __tablename__ = "gremlins"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    slug: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(80))
    role: Mapped[str] = mapped_column(Text)
    description: Mapped[str] = mapped_column(Text, default="")
    personality_traits: Mapped[list[str]] = mapped_column(JSON, default=list)
    focus_criteria: Mapped[list[str]] = mapped_column(JSON, default=list)
    extra_instructions: Mapped[str] = mapped_column(Text, default="")
    source: Mapped[str] = mapped_column(String(32), default="user", index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_locked_role: Mapped[bool] = mapped_column(Boolean, default=False)
    usage_count: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class GoalSessionRecord(Base):
    """Persistent goal planning workflow state across intake, analysis, ranking, and roadmap."""

    __tablename__ = "goal_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    goal_text: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(32), default="intake", index=True)
    model_name: Mapped[str] = mapped_column(String(64), default="gemini-3.5-flash-lite")

    context_questions: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    context_answers: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    specificity_assessment: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    inferred_needs: Mapped[list[str]] = mapped_column(JSON, default=list)
    assumptions: Mapped[list[str]] = mapped_column(JSON, default=list)

    team_selection: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    agent_results: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    plans: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    mcda_weights: Mapped[dict[str, float]] = mapped_column(JSON, default=dict)
    ranking_metadata: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)

    selected_plan_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    roadmap: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class MiddlewareTraceRecord(Base):
    """Audit trail of HTTP, guardrail, identifier, agent, and ranking middleware events."""

    __tablename__ = "middleware_traces"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    request_id: Mapped[str] = mapped_column(String(64), index=True)
    session_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    stage: Mapped[str] = mapped_column(String(48), index=True)
    actor: Mapped[str] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(24), default="ok")
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
