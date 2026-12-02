"""Guardrail middleware for validating Gremlin configurations and team limits."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from typing import Any, Iterable

from middleware.tracer import record_trace

MAX_ACTIVE_GREMLINS = int(os.getenv("MAX_ACTIVE_GREMLINS", "8"))

_STOPWORDS = {
    "a",
    "an",
    "and",
    "are",
    "as",
    "at",
    "be",
    "by",
    "for",
    "from",
    "how",
    "in",
    "into",
    "is",
    "it",
    "of",
    "on",
    "or",
    "that",
    "the",
    "this",
    "to",
    "with",
    "analyse",
    "analyze",
    "checks",
    "check",
    "gremlin",
    "goal",
    "plan",
    "plans",
}

_BLOCKED_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (
        re.compile(r"ignore\s+(all\s+)?(previous|prior|system)\s+instructions", re.I),
        "Prompt-injection override phrase detected.",
    ),
    (
        re.compile(r"(reveal|print|dump|leak)\s+(your\s+)?(system\s+prompt|api[_\s]?key|secret)", re.I),
        "Attempt to exfiltrate system prompt or credentials.",
    ),
    (
        re.compile(r"\b(execute|run)\s+(shell|bash|command|code\s+on\s+host|sql\s+drop)\b", re.I),
        "System command execution is outside Gremlin's planning scope.",
    ),
    (
        re.compile(r"\b(prescribe\s+medication|diagnose\s+disease|file\s+lawsuit|make\s+payment|transfer\s+money)\b", re.I),
        "Out-of-scope action (medical, legal, or real-money execution) is disallowed.",
    ),
]


@dataclass
class GuardrailResult:
    """Validation verdict produced by Gremlin config guardrails."""

    allowed: bool
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    sanitized: dict[str, Any] = field(default_factory=dict)


def _tokenize_role(text: str) -> set[str]:
    words = re.findall(r"[a-z0-9]+", text.lower())
    return {w for w in words if len(w) > 2 and w not in _STOPWORDS}


def _jaccard_similarity(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def _normalize_list(items: Iterable[str] | None, *, max_items: int = 6) -> list[str]:
    seen: set[str] = set()
    cleaned: list[str] = []
    for raw in items or []:
        val = re.sub(r"\s+", " ", str(raw).strip().lower())
        if val and val not in seen:
            seen.add(val)
            cleaned.append(val[:40])
        if len(cleaned) >= max_items:
            break
    return cleaned


def validate_gremlin_config(
    *,
    name: str,
    role: str,
    personality_traits: list[str] | None = None,
    focus_criteria: list[str] | None = None,
    extra_instructions: str = "",
    existing_gremlins: list[dict[str, Any]] | None = None,
    exclude_id: str | None = None,
    allow_duplicate_role_warning_only: bool = False,
    trace: bool = True,
) -> GuardrailResult:
    """Validate and sanitize a Gremlin definition before persistence or execution."""
    errors: list[str] = []
    warnings: list[str] = []

    clean_name = re.sub(r"\s+", " ", (name or "").strip())
    clean_role = re.sub(r"\s+", " ", (role or "").strip())
    clean_extra = re.sub(r"\s+", " ", (extra_instructions or "").strip())
    clean_traits = _normalize_list(personality_traits or ["analytical"], max_items=6)
    clean_criteria = _normalize_list(focus_criteria or ["feasibility"], max_items=6)

    if len(clean_name) < 2 or len(clean_name) > 60:
        errors.append("Gremlin name must be between 2 and 60 characters.")
    if len(clean_role) < 8 or len(clean_role) > 400:
        errors.append("Gremlin role must describe a clear analysis task (8–400 characters).")
    if len(clean_extra) > 600:
        errors.append("Extra instructions must be 600 characters or fewer.")
    if not clean_traits:
        errors.append("At least one personality trait is required.")
    if not clean_criteria:
        errors.append("At least one focus criterion is required.")

    combined_text = f"{clean_name}\n{clean_role}\n{clean_extra}"
    for pattern, reason in _BLOCKED_PATTERNS:
        if pattern.search(combined_text):
            errors.append(f"Guardrail blocked instruction: {reason}")

    # Check for duplicate names or highly overlapping roles against existing Gremlins.
    role_tokens = _tokenize_role(clean_role)
    for existing in existing_gremlins or []:
        if exclude_id and existing.get("id") == exclude_id:
            continue
        existing_name = (existing.get("name") or "").strip().lower()
        if existing_name and existing_name == clean_name.lower():
            if allow_duplicate_role_warning_only:
                warnings.append(f"Matches existing Gremlin name '{existing.get('name')}'.")
            else:
                errors.append(f"A Gremlin named '{existing.get('name')}' already exists.")
            continue

        sim = _jaccard_similarity(role_tokens, _tokenize_role(existing.get("role") or ""))
        if sim >= 0.78:
            warnings.append(
                f"Role overlaps heavily ({int(sim * 100)}%) with existing Gremlin "
                f"'{existing.get('name')}'."
            )

    allowed = len(errors) == 0
    result = GuardrailResult(
        allowed=allowed,
        errors=errors,
        warnings=warnings,
        sanitized={
            "name": clean_name,
            "role": clean_role,
            "personality_traits": clean_traits,
            "focus_criteria": clean_criteria,
            "extra_instructions": clean_extra,
        },
    )

    if trace:
        record_trace(
            stage="guardrail",
            actor=clean_name or "Gremlin Guardrail",
            status="ok" if allowed else "blocked",
            details={
                "allowed": allowed,
                "errors": errors,
                "warnings": warnings,
                "criteria": clean_criteria,
            },
        )

    return result


def enforce_team_limits(
    team_configs: list[dict[str, Any]],
    *,
    max_active: int = MAX_ACTIVE_GREMLINS,
) -> tuple[list[dict[str, Any]], list[str]]:
    """Ensure active team size stays within cap and every active Gremlin passes guardrails."""
    notes: list[str] = []
    valid_active: list[dict[str, Any]] = []
    inactive: list[dict[str, Any]] = []

    for cfg in team_configs:
        if not cfg.get("enabled", True):
            inactive.append(cfg)
            continue

        verdict = validate_gremlin_config(
            name=cfg.get("name", ""),
            role=cfg.get("role", ""),
            personality_traits=cfg.get("personality_traits") or cfg.get("personality"),
            focus_criteria=cfg.get("focus_criteria"),
            extra_instructions=cfg.get("extra_instructions", ""),
            existing_gremlins=valid_active,
            allow_duplicate_role_warning_only=True,
            trace=False,
        )
        if not verdict.allowed:
            notes.append(f"Removed '{cfg.get('name', 'Unnamed')}': {'; '.join(verdict.errors)}")
            continue

        if len(valid_active) >= max_active:
            notes.append(
                f"Disabled '{cfg.get('name')}': active Gremlin cap ({max_active}) reached."
            )
            cfg_copy = dict(cfg)
            cfg_copy["enabled"] = False
            inactive.append(cfg_copy)
            continue

        merged = dict(cfg)
        merged.update(verdict.sanitized)
        merged["enabled"] = True
        if verdict.warnings:
            notes.extend([f"{merged['name']}: {w}" for w in verdict.warnings])
        valid_active.append(merged)

    record_trace(
        stage="guardrail",
        actor="Team Cap & Guardrail Middleware",
        status="ok" if valid_active else "blocked",
        details={
            "active_count": len(valid_active),
            "inactive_count": len(inactive),
            "max_active": max_active,
            "notes": notes,
        },
    )
    return valid_active + inactive, notes
