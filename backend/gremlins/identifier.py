"""Gremlin Identifier: local Ollama model check with automatic Gemini API fallback (Section 6.3)."""

from __future__ import annotations

import os
import re
import time
from typing import Any

import httpx

from gremlins.schemas import IdentifierJSON
from llm_client import GeminiProvider
from middleware.guardrails import MAX_ACTIVE_GREMLINS, validate_gremlin_config
from middleware.output_validator import validate_or_repair_json
from middleware.tracer import record_trace

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434")
OLLAMA_IDENTIFIER_MODEL = os.getenv("OLLAMA_IDENTIFIER_MODEL", "gremlin-identifier")
ENABLE_LOCAL_OLLAMA = os.getenv("ENABLE_LOCAL_OLLAMA", "false").strip().lower() in {
    "1",
    "true",
    "yes",
    "on",
}


def _slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return slug or "custom-gremlin"


async def _try_local_ollama(goal_text: str, available_summary: str) -> IdentifierJSON | None:
    """Attempt team selection via a local Ollama model when ENABLE_LOCAL_OLLAMA=true."""
    if not ENABLE_LOCAL_OLLAMA:
        return None
    started = time.perf_counter()
    prompt = (
        "You are the Gremlin Identifier. Given a user goal, return ONLY valid JSON matching "
        "{default_gremlins: {wallet, timekeeper, possibility, risk, resource, strategist}, "
        "new_gremlins: [{name, role, personality, focus_criteria, extra_instructions}], reasoning}.\n"
        f"Available Gremlins:\n{available_summary}\n\nGoal: {goal_text}"
    )
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(connect=0.3, read=2.0, write=1.0, pool=0.5)) as client:
            resp = await client.post(
                f"{OLLAMA_URL.rstrip('/')}/api/generate",
                json={
                    "model": OLLAMA_IDENTIFIER_MODEL,
                    "prompt": prompt,
                    "format": "json",
                    "stream": False,
                },
            )
            if resp.status_code != 200:
                raise RuntimeError(f"Ollama HTTP {resp.status_code}")
            raw_json = resp.json().get("response", "")
            parsed = await validate_or_repair_json(
                raw_json,
                IdentifierJSON,
                actor="Gremlin Identifier (Ollama)",
            )
            latency_ms = int((time.perf_counter() - started) * 1000)
            record_trace(
                stage="identifier",
                actor="Gremlin Identifier (Local Ollama)",
                status="ok",
                latency_ms=latency_ms,
                details={"model": OLLAMA_IDENTIFIER_MODEL, "source": "local_ollama"},
            )
            return parsed
    except Exception as exc:
        latency_ms = int((time.perf_counter() - started) * 1000)
        record_trace(
            stage="identifier",
            actor="Gremlin Identifier (Local Ollama)",
            status="fallback",
            latency_ms=latency_ms,
            details={
                "reason": str(exc)[:200],
                "fallback": "Gemini LLM API",
            },
        )
        return None


def assemble_team_selection(
    *,
    default_gremlins: DefaultGremlinFlags | dict[str, Any],
    new_gremlins: list[Any],
    reasoning: str,
    available_gremlins: list[dict[str, Any]],
    identifier_source: str,
) -> dict[str, Any]:
    """Assemble and guardrail-validate a team dict from identifier flags and new Gremlin specs."""
    default_list = [g for g in available_gremlins if g.get("source") == "default"]
    user_list = [g for g in available_gremlins if g.get("source") == "user" and g.get("is_active", True)]

    flags = (
        default_gremlins.model_dump()
        if hasattr(default_gremlins, "model_dump")
        else dict(default_gremlins)
    )
    # Always ensure possibility is available unless user explicitly toggles it off later.
    flags["possibility"] = True

    team: list[dict[str, Any]] = []
    for g in default_list:
        team.append(
            {
                "gremlin_id": g["id"],
                "slug": g["slug"],
                "name": g["name"],
                "role": g["role"],
                "personality_traits": g.get("personality_traits", []),
                "focus_criteria": g.get("focus_criteria", []),
                "extra_instructions": g.get("extra_instructions", ""),
                "source": "default",
                "enabled": bool(flags.get(g["slug"], True)) and g.get("is_active", True),
                "save_to_library": False,
            }
        )

    for ug in user_list:
        team.append(
            {
                "gremlin_id": ug["id"],
                "slug": ug["slug"],
                "name": ug["name"],
                "role": ug["role"],
                "personality_traits": ug.get("personality_traits", []),
                "focus_criteria": ug.get("focus_criteria", []),
                "extra_instructions": ug.get("extra_instructions", ""),
                "source": "user",
                "enabled": False,
                "save_to_library": False,
            }
        )

    guardrail_notes: list[str] = []
    for ng in list(new_gremlins)[:2]:
        ng_name = ng.name if hasattr(ng, "name") else ng.get("name", "")
        ng_role = ng.role if hasattr(ng, "role") else ng.get("role", "")
        ng_pers = ng.personality if hasattr(ng, "personality") else ng.get("personality", [])
        ng_crit = ng.focus_criteria if hasattr(ng, "focus_criteria") else ng.get("focus_criteria", [])
        ng_extra = ng.extra_instructions if hasattr(ng, "extra_instructions") else ng.get("extra_instructions", "")

        verdict = validate_gremlin_config(
            name=ng_name,
            role=ng_role,
            personality_traits=ng_pers,
            focus_criteria=ng_crit,
            extra_instructions=ng_extra,
            existing_gremlins=team,
            allow_duplicate_role_warning_only=True,
        )
        if not verdict.allowed:
            guardrail_notes.append(
                f"Blocked auto-generated '{ng_name}': {'; '.join(verdict.errors)}"
            )
            continue
        if verdict.warnings:
            guardrail_notes.extend([f"{ng_name}: {w}" for w in verdict.warnings])

        sanitized = verdict.sanitized
        team.append(
            {
                "gremlin_id": None,
                "slug": _slugify(sanitized["name"]),
                "name": sanitized["name"],
                "role": sanitized["role"],
                "personality_traits": sanitized["personality_traits"],
                "focus_criteria": sanitized["focus_criteria"],
                "extra_instructions": sanitized["extra_instructions"],
                "source": "system_generated",
                "enabled": True,
                "save_to_library": False,
            }
        )

    return {
        "identifier_source": identifier_source,
        "reasoning": reasoning,
        "guardrail_notes": guardrail_notes,
        "members": team,
    }


async def identify_gremlin_team(
    *,
    goal_text: str,
    available_gremlins: list[dict[str, Any]],
    provider: GeminiProvider,
    model: str | None = None,
) -> dict[str, Any]:
    """Identify which default, library, and newly created Gremlins a goal needs."""
    default_list = [g for g in available_gremlins if g.get("source") == "default"]
    user_list = [g for g in available_gremlins if g.get("source") == "user" and g.get("is_active", True)]

    available_summary = "\n".join(
        f"- {g['slug']} ({g['name']}): {g['role']}" for g in default_list
    )
    if user_list:
        available_summary += "\nUser library Gremlins:\n" + "\n".join(
            f"- {g['slug']} ({g['name']}): {g['role']}" for g in user_list
        )

    identifier_source = "local_ollama"
    parsed = await _try_local_ollama(goal_text, available_summary)

    if parsed is None:
        identifier_source = "llm_fallback"
        prompt = f"""You are the Gremlin Identifier.
Select the leanest high-impact Gremlin team for this goal (aim for 3 to 4 active Gremlins total).

Available Gremlins:
{available_summary}

Rules:
1. Enable ONLY the 3-4 most critical flags in default_gremlins (always keep 'possibility' and 'strategist' true; enable 'wallet', 'timekeeper', 'risk', or 'resource' only where directly impactful).
2. Set new_gremlins to [] unless there is a clear missing domain specialty (at most 1 new Gremlin).
3. Keep reasoning under 15 words.

User goal:
\"\"\"{goal_text}\"\"\"
"""
        parsed, _ = await provider.generate_structured(
            prompt,
            IdentifierJSON,
            actor="Gremlin Identifier (Gemini Fallback)",
            stage="identifier",
            model=model,
            system_instruction="Select a lean 3-4 agent Gremlin team in strict JSON.",
            max_tokens=350,
        )

    return assemble_team_selection(
        default_gremlins=parsed.default_gremlins,
        new_gremlins=parsed.new_gremlins,
        reasoning=parsed.reasoning,
        available_gremlins=available_gremlins,
        identifier_source=identifier_source,
    )
