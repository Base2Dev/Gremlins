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
        f"You are {name}, an independent specialist AI agent inside the Gremlin decision-support system.\n"
        f"Your analytical role: {role}\n"
        f"Your style/personality traits: {traits} (personality shapes tone only—always perform rigorous analysis).\n"
        f"Your primary judging criteria: {criteria}\n"
        f"Special instructions: {extra}\n"
        "Always return structured, specific, actionable findings grounded in the user's goal and constraints."
    )

    prompt = f"""Analyze the following user goal strictly from your specialist lens ({name}).

User Goal:
\"\"\"{goal_text}\"\"\"

User Context Answers:
{answers_block}

Inferred Needs:
{needs_block}

Current Working Assumptions:
{assumptions_block}

Instructions:
- Provide 3-5 concrete findings specific to your role.
- List 2-4 constraints, obstacles, or risks from your lens.
- Provide 2-4 actionable recommendations.
- In proposed_approaches: if you are Possibility Gremlin, provide at least 3 genuinely distinct approaches (with at least 1 less-obvious path). Other Gremlins may suggest 1-2 tactical variations relevant to their lens.
- In criteria_emphasis: explain briefly how you judge candidate plans against your focus criteria ({criteria}).
"""

    parsed, llm_meta = await provider.generate_structured(
        prompt,
        GremlinAnalysisResult,
        actor=name,
        stage="agent_execution",
        model=model,
        system_instruction=system_instruction,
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
