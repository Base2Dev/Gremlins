"""Main Gremlin (Coordinator) orchestrating intake, parallel agents, MCDA ranking, and roadmaps."""

from __future__ import annotations

import asyncio
from typing import Any

from gremlins.identifier import identify_gremlin_team
from gremlins.mcda import DEFAULT_MCDA_WEIGHTS, rank_plans_mcda
from gremlins.runner import run_gremlin_agent
from gremlins.schemas import (
    IntakeDiscoveryLLMOutput,
    PlanSynthesisLLMOutput,
    RoadmapLLMOutput,
)
from llm_client import GeminiProvider
from middleware.guardrails import enforce_team_limits
from middleware.tracer import record_trace


async def run_goal_intake(
    *,
    goal_text: str,
    available_gremlins: list[dict[str, Any]],
    provider: GeminiProvider,
    model: str | None = None,
) -> dict[str, Any]:
    """Run Main Gremlin context discovery and Gremlin Identifier in parallel."""
    discovery_prompt = f"""You are the Main Gremlin (Coordinator).
A user entered this goal:
\"\"\"{goal_text}\"\"\"

Your job is to eliminate the burden of prompt engineering:
1. Identify missing context details (budget, time available per week, deadline, current skill level, preferences, constraints).
2. Generate 3 to 5 short, high-impact follow-up questions with 2 to 4 quick_picks each so the user can click answers quickly (or skip them).
3. Infer unstated needs between the lines of the goal (inferred_needs).
4. List explicit working assumptions (assumptions) that will be used if the user skips questions, so the user can verify or correct them.
"""

    discovery_task = provider.generate_structured(
        discovery_prompt,
        IntakeDiscoveryLLMOutput,
        actor="Main Gremlin (Context Discovery)",
        stage="context_discovery",
        model=model,
        system_instruction="You are the Main Gremlin Coordinator. Ask targeted, concise context questions and surface clear assumptions.",
    )
    identifier_task = identify_gremlin_team(
        goal_text=goal_text,
        available_gremlins=available_gremlins,
        provider=provider,
        model=model,
    )

    (discovery_out, _), team_selection = await asyncio.gather(discovery_task, identifier_task)

    # Apply team cap & guardrail middleware to initial selection.
    validated_members, cap_notes = enforce_team_limits(team_selection["members"])
    team_selection["members"] = validated_members
    team_selection["guardrail_notes"] = list(team_selection.get("guardrail_notes", [])) + cap_notes

    return {
        "context_questions": [q.model_dump() for q in discovery_out.questions[:5]],
        "inferred_needs": discovery_out.inferred_needs,
        "assumptions": discovery_out.assumptions,
        "domain_summary": discovery_out.domain_summary,
        "team_selection": team_selection,
    }


async def run_multi_agent_analysis(
    *,
    goal_text: str,
    context_answers: dict[str, Any],
    assumptions: list[str],
    inferred_needs: list[str],
    team_members: list[dict[str, Any]],
    mcda_weights: dict[str, float] | None,
    provider: GeminiProvider,
    model: str | None = None,
) -> dict[str, Any]:
    """Execute active specialist Gremlins in parallel, synthesize distinct plans, and rank via MCDA+TOPSIS."""
    validated_members, notes = enforce_team_limits(team_members)
    active_gremlins = [m for m in validated_members if m.get("enabled", True)]
    if not active_gremlins:
        raise ValueError("At least one valid specialist Gremlin must be enabled to run analysis.")

    # Wave 1: Run all enabled specialist Gremlins concurrently.
    agent_tasks = [
        run_gremlin_agent(
            gremlin_cfg=cfg,
            goal_text=goal_text,
            context_answers=context_answers,
            assumptions=assumptions,
            inferred_needs=inferred_needs,
            provider=provider,
            model=model,
        )
        for cfg in active_gremlins
    ]
    agent_results = await asyncio.gather(*agent_tasks)

    # Wave 2: Main Gremlin synthesizes 3-4 concrete, distinct Plans grounded in specialist results.
    findings_digest = "\n\n".join(
        f"### {res['name']} ({res['role']})\n"
        f"Summary: {res['analysis']['summary']}\n"
        f"Findings: {'; '.join(res['analysis']['key_findings'])}\n"
        f"Risks/Constraints: {'; '.join(res['analysis']['constraints_or_risks'])}\n"
        f"Recommendations: {'; '.join(res['analysis']['recommendations'])}\n"
        f"Proposed Approaches: {'; '.join(res['analysis'].get('proposed_approaches', []))}"
        for res in agent_results
    )

    answers_text = "\n".join(f"- {k}: {v}" for k, v in context_answers.items() if str(v).strip()) or "Skipped/None"
    assumptions_text = "\n".join(f"- {a}" for a in assumptions) or "None"

    synthesis_prompt = f"""You are the Main Gremlin (Coordinator).
Synthesize the specialist Gremlin analyses below into 3 distinct, concrete candidate plans (Plan A, Plan B, Plan C) for the user's goal.

User Goal:
\"\"\"{goal_text}\"\"\"

Context Answers:
{answers_text}

Working Assumptions:
{assumptions_text}

Specialist Gremlin Findings:
{findings_digest}

Requirements:
1. Produce 3 genuinely different plans (e.g. Plan A: structured/fast-track, Plan B: balanced/cost-conscious, Plan C: creative/less-obvious alternative with is_non_obvious=true).
2. Incorporate concrete numbers, tools, costs, and timelines informed by the specialist Gremlins.
3. In agent_citations, explicitly state how each relevant Gremlin (including any custom or dynamic Gremlins) influenced or judged the plan.
4. Score each plan honestly from 0 to 10 on: expected_results, time_fit, cost_efficiency (10=very low cost/affordable), feasibility, resources_fit, risk_safety (10=very safe/low risk). Differentiate the scores realistically so trade-offs are clear!
"""

    synthesis_out, _ = await provider.generate_structured(
        synthesis_prompt,
        PlanSynthesisLLMOutput,
        actor="Main Gremlin (Plan Synthesis)",
        stage="plan_synthesis",
        model=model,
        system_instruction="You are the Main Gremlin Coordinator combining multi-agent findings into distinct, fairly scored plans.",
    )

    raw_plans = [p.model_dump() for p in synthesis_out.plans]
    weights = mcda_weights or dict(DEFAULT_MCDA_WEIGHTS)
    ranked_plans, ranking_meta = rank_plans_mcda(raw_plans, weights)

    record_trace(
        stage="mcda_ranking",
        actor="MCDA + TOPSIS Engine",
        status="ok",
        details={
            "plan_count": len(ranked_plans),
            "top_plan": ranked_plans[0]["title"] if ranked_plans else None,
            "top_choice_stable": ranking_meta.get("top_choice_stable"),
            "full_order_stable": ranking_meta.get("full_order_stable"),
        },
    )

    return {
        "team_members": validated_members,
        "guardrail_notes": notes,
        "agent_results": agent_results,
        "plans": ranked_plans,
        "ranking_metadata": ranking_meta,
        "coordinator_note": synthesis_out.coordinator_note,
    }


async def generate_plan_roadmap(
    *,
    goal_text: str,
    chosen_plan: dict[str, Any],
    context_answers: dict[str, Any],
    assumptions: list[str],
    provider: GeminiProvider,
    model: str | None = None,
) -> dict[str, Any]:
    """Build a trackable step-by-step roadmap with dependencies and milestones for the selected plan."""
    roadmap_prompt = f"""You are the Main Gremlin (Roadmap Builder).
Build a clear, actionable, trackable roadmap for the user's chosen plan.

User Goal:
\"\"\"{goal_text}\"\"\"

Chosen Plan:
Title: {chosen_plan.get('title')}
Tagline: {chosen_plan.get('tagline')}
Estimated Duration: {chosen_plan.get('estimated_duration')}
Estimated Cost: {chosen_plan.get('estimated_cost')}
Strategic Phases: {'; '.join(chosen_plan.get('approach_steps', []))}

Context Answers: {context_answers}
Working Assumptions: {assumptions}

Requirements:
- Create 6 to 10 concrete tasks across clear phases, with realistic timeframes, explicit task dependencies (using task IDs like 't1'), needed resources, and expected outcomes.
- Include 3 to 5 major milestones.
"""

    roadmap_out, _ = await provider.generate_structured(
        roadmap_prompt,
        RoadmapLLMOutput,
        actor="Main Gremlin (Roadmap Builder)",
        stage="roadmap",
        model=model,
        system_instruction="You produce structured, dependency-aware execution roadmaps.",
    )

    data = roadmap_out.model_dump()
    for task in data["tasks"]:
        task["done"] = False
    return data
