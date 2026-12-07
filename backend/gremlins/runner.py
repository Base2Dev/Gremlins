"""Unified async runner for executing any Gremlin (default, dynamic, or user-created)."""

from __future__ import annotations

from typing import Any

from gremlins.schemas import GremlinAnalysisResult
from llm_client import GeminiProvider


async def run_gremlin_agent(
    *,
    gremlin_cfg: dict[str, Any],
    goal_text: str,
    context_answers: dict[str, Any],
    assumptions: list[str],
    inferred_needs: list[str],
    provider: GeminiProvider,
    model: str | None = None,
) -> dict[str, Any]:
    """Execute one specialist Gremlin and return its structured analysis result."""
    name = gremlin_cfg["name"]
    role = gremlin_cfg["role"]
    traits = ", ".join(gremlin_cfg.get("personality_traits") or ["analytical"])
    criteria = ", ".join(gremlin_cfg.get("focus_criteria") or ["feasibility"])
    extra = gremlin_cfg.get("extra_instructions") or "None."

    answers_block = (
        "\n".join(f"- {k}: {v}" for k, v in context_answers.items() if str(v).strip())
        or "No additional answers provided."
    )
    assumptions_block = "\n".join(f"- {a}" for a in assumptions) or "None listed."
    needs_block = "\n".join(f"- {n}" for n in inferred_needs) or "None."

    system_instruction = (
        f"You are {name}, specialist agent in Gremlin. Role: {role}. "
        f"Traits: {traits}. Criteria: {criteria}. Extra: {extra}\n"
        "Be ultra-concise and high-signal. No filler prose."
    )

    prompt = f"""Analyze concisely from your specialist lens ({name}).

Goal: \"\"\"{goal_text}\"\"\"
Answers: {answers_block}
Assumptions: {assumptions_block}
Needs: {needs_block}

Rules:
- summary: 1 crisp sentence (max 20 words).
- key_findings: 2-3 short bullets (max 12 words each).
- constraints_or_risks: 1-2 short bullets (max 12 words each).
- recommendations: 1-2 short bullets (max 12 words each).
- proposed_approaches: if Possibility Gremlin, give 3 genuinely distinct places/options; otherwise 0-1.
"""

    parsed, llm_meta = await provider.generate_structured(
        prompt,
        GremlinAnalysisResult,
        actor=name,
        stage="agent_execution",
        model=model,
        system_instruction=system_instruction,
        max_tokens=500,
    )

    return {
        "slug": gremlin_cfg.get("slug", name.lower().replace(" ", "-")),
        "name": name,
        "role": role,
        "source": gremlin_cfg.get("source", "default"),
        "personality_traits": gremlin_cfg.get("personality_traits", []),
        "focus_criteria": gremlin_cfg.get("focus_criteria", []),
        "provider": llm_meta.provider,
        "fallback_used": llm_meta.fallback_used,
        "model": llm_meta.model,
        "latency_ms": llm_meta.latency_ms,
        "usage": llm_meta.usage,
        "interaction_id": llm_meta.interaction_id,
        "analysis": parsed.model_dump(),
    }
