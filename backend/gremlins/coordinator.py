"""Main Gremlin (Coordinator) orchestrating intake, parallel agents, MCDA ranking, and roadmaps."""

from __future__ import annotations

import asyncio
import os
import re
from typing import Any

from gremlins.enricher import enrich_plans_live, enrich_roadmap_live
from gremlins.identifier import ENABLE_LOCAL_OLLAMA, assemble_team_selection, identify_gremlin_team
from gremlins.mcda import DEFAULT_MCDA_WEIGHTS, rank_plans_mcda
from gremlins.runner import run_gremlin_agent
from gremlins.schemas import (
    FollowUpQuestioningLLMOutput,
    IntakeDiscoveryLLMOutput,
    IntakeWithTeamLLMOutput,
    MultiGremlinPanelOutput,
    PlanSynthesisLLMOutput,
    RoadmapLLMOutput,
)
from llm_client import GeminiProvider
from middleware.guardrails import enforce_team_limits
from middleware.tracer import record_trace


def _format_team_roster_for_questioning(team_members: list[dict[str, Any]]) -> str:
    active = [m for m in team_members if m.get("enabled", True)]
    if not active:
        return "- main (Main Gremlin): Understands the overall goal and missing constraints."
    return "\n".join(
        f"- slug='{m.get('slug')}' | name='{m.get('name')}' | role={m.get('role')} "
        f"| focus={', '.join(m.get('focus_criteria') or [])}"
        for m in active
    )


def _resolve_asking_gremlin(
    asked_by_slug: str,
    asked_by_name: str,
    team_members: list[dict[str, Any]],
) -> tuple[str, str]:
    """Match an LLM-selected Gremlin attribution to an actual team member cleanly."""
    slug_l = (asked_by_slug or "").strip().lower()
    name_l = (asked_by_name or "").strip().lower()
    active = [m for m in team_members if m.get("enabled", True)] or team_members

    for m in active:
        m_slug = str(m.get("slug") or "").lower()
        m_name = str(m.get("name") or "").lower()
        if slug_l and (slug_l == m_slug or slug_l in m_slug or m_slug in slug_l):
            return m["slug"], m["name"]
        if name_l and (name_l == m_name or name_l in m_name or m_name in name_l):
            return m["slug"], m["name"]

    if slug_l == "main" or "main" in name_l or not active:
        return "main", "Main Gremlin"
    return active[0]["slug"], active[0]["name"]


def _normalize_questions(
    questions: list[Any],
    team_members: list[dict[str, Any]],
    *,
    round_num: int,
    existing_ids: set[str] | None = None,
) -> list[dict[str, Any]]:
    seen = set(existing_ids or set())
    normalized: list[dict[str, Any]] = []
    for idx, raw_q in enumerate(questions, start=1):
        q = raw_q.model_dump() if hasattr(raw_q, "model_dump") else dict(raw_q)
        base_id = re.sub(r"[^a-z0-9_]+", "_", (q.get("id") or f"q_{round_num}_{idx}").lower()).strip("_")
        if not base_id:
            base_id = f"q_{round_num}_{idx}"
        qid = base_id
        suffix = 2
        while qid in seen:
            qid = f"{base_id}_{suffix}"
            suffix += 1
        seen.add(qid)

        slug, name = _resolve_asking_gremlin(
            q.get("asked_by_slug", ""),
            q.get("asked_by_name", ""),
            team_members,
        )
        q["id"] = qid
        q["asked_by_slug"] = slug
        q["asked_by_name"] = name
        q["round"] = round_num
        q["priority"] = q.get("priority") if q.get("priority") in ("essential", "helpful") else "essential"
        normalized.append(q)
    return normalized


def _fallback_questions_if_empty(goal_text: str) -> list[dict[str, Any]]:
    """Safety net if an LLM returns empty questions on a clearly underspecified goal."""
    gl = goal_text.lower()
    if any(k in gl for k in ("trip", "vacation", "travel", "holiday", "tour", "visit")):
        return [
            {
                "id": "departure_and_travelers",
                "question": "Which city/country are you traveling from, and who is going?",
                "quick_picks": ["Solo from my city", "Couple", "Family", "Friends group"],
                "why_it_matters": "Needed to calculate real distances, transit, and visas.",
                "asked_by_slug": "resource",
                "asked_by_name": "Resource Gremlin",
                "priority": "essential",
                "round": 1,
            },
            {
                "id": "budget",
                "question": "What is your total trip budget?",
                "quick_picks": ["Under $500", "$500 - $1,500", "$1,500 - $4,000", "$4,000+"],
                "why_it_matters": "Determines destination range, flights, and stay tier.",
                "asked_by_slug": "wallet",
                "asked_by_name": "Wallet Gremlin",
                "priority": "essential",
                "round": 1,
            },
            {
                "id": "timeframe",
                "question": "When can you go and for how many days?",
                "quick_picks": ["2-3 days", "5-7 days", "10-14 days", "Flexible"],
                "why_it_matters": "Determines how far you can travel and seasonal fit.",
                "asked_by_slug": "timekeeper",
                "asked_by_name": "Timekeeper Gremlin",
                "priority": "essential",
                "round": 1,
            },
            {
                "id": "trip_vibe",
                "question": "What kind of places or experience do you want?",
                "quick_picks": ["Mountains & Nature", "Beach & Relax", "City & History", "Food & Culture"],
                "why_it_matters": "Matches recommended places to your interests.",
                "asked_by_slug": "possibility",
                "asked_by_name": "Possibility Gremlin",
                "priority": "essential",
                "round": 1,
            },
        ]
    return [
        {
            "id": "specific_focus",
            "question": "What specific topic, tool, or outcome do you want to focus on?",
            "quick_picks": ["Core fundamentals", "Hands-on project", "Career / job prep"],
            "why_it_matters": "Focuses every plan and resource on your exact target.",
            "asked_by_slug": "possibility",
            "asked_by_name": "Possibility Gremlin",
            "priority": "essential",
            "round": 1,
        },
        {
            "id": "current_level",
            "question": "What is your current starting level?",
            "quick_picks": ["Complete beginner", "Know basics", "Intermediate"],
            "why_it_matters": "Avoids repeating basics or skipping prerequisites.",
            "asked_by_slug": "resource",
            "asked_by_name": "Resource Gremlin",
            "priority": "essential",
            "round": 1,
        },
        {
            "id": "timeframe_hours",
            "question": "How many hours per week and total weeks do you have?",
            "quick_picks": ["5 hrs/wk (8-12 wks)", "10 hrs/wk (6-8 wks)", "15+ hrs/wk (4 wks)"],
            "why_it_matters": "Sets realistic pacing and scope.",
            "asked_by_slug": "timekeeper",
            "asked_by_name": "Timekeeper Gremlin",
            "priority": "essential",
            "round": 1,
        },
    ]


async def run_goal_intake(
    *,
    goal_text: str,
    available_gremlins: list[dict[str, Any]],
    provider: GeminiProvider,
    model: str | None = None,
) -> dict[str, Any]:
    """Select lean Gremlin team + run specificity & back-questioning in 1 low-latency pass."""
    roster_text = _format_team_roster_for_questioning(available_gremlins)

    intake_rules = f"""User Goal:
\"\"\"{goal_text}\"\"\"

Available Gremlin Roster:
{roster_text}

Task — Lean Team Selection + Specificity Check + Gremlin Back-Questioning:
1. Judge `is_specific_enough` (bool) and `specificity_score` (0-100).
   - Short/broad goals (e.g. "plan a trip", "learn coding", "start a business") MUST have `is_specific_enough: false`, score <= 40, and 3-5 `questions`.
   - Never return empty `questions` when `is_specific_enough` is `false`.
2. For travel/trip goals without an explicit starting city: you MUST include a `resource` Gremlin question asking which city/country the user is departing from (e.g. `id: "departure_location"`), plus `wallet` (budget), `timekeeper` (dates & days), and `possibility` (trip vibe).
3. For learning/coding goals without a chosen language/stack: you MUST ask which language/domain (`possibility` or `resource`), current level (`resource`), and weekly hours (`timekeeper`).
4. Attribute every question (`asked_by_slug`, `asked_by_name`) to the right Gremlin from the roster above, with 2-4 crisp `quick_picks`, 1-line `why_it_matters`, and `round: 1`.
5. Keep `readiness_summary` to 1 short sentence, `inferred_needs` to 2-3 items, and `assumptions` to 2-3 short items.
"""

    if ENABLE_LOCAL_OLLAMA:
        identifier_task = identify_gremlin_team(
            goal_text=goal_text,
            available_gremlins=available_gremlins,
            provider=provider,
            model=model,
        )
        discovery_task = provider.generate_structured(
            intake_rules,
            IntakeDiscoveryLLMOutput,
            actor="Main Gremlin (Specificity & Questioning)",
            stage="context_discovery",
            model=model,
            system_instruction="Assess goal specificity and assign short clarifying questions to specialist Gremlins.",
            max_tokens=850,
        )
        team_selection, (discovery_out, _) = await asyncio.gather(identifier_task, discovery_task)
    else:
        combined_prompt = (
            intake_rules
            + "\n6. Team selection (`default_gremlins`, `new_gremlins`, `team_reasoning`): enable ONLY the 3-4 most useful default Gremlins (always keep `possibility` true; keep `new_gremlins` empty unless a major domain specialty is missing, max 1)."
        )
        combined_out, _ = await provider.generate_structured(
            combined_prompt,
            IntakeWithTeamLLMOutput,
            actor="Main Gremlin (Intake & Team)",
            stage="context_discovery",
            model=model,
            system_instruction="Select a lean 3-4 Gremlin team, score goal specificity, and generate Gremlin-attributed clarifying questions in strict JSON.",
            max_tokens=1150,
        )
        discovery_out = combined_out
        team_selection = assemble_team_selection(
            default_gremlins=combined_out.default_gremlins,
            new_gremlins=combined_out.new_gremlins,
            reasoning=combined_out.team_reasoning,
            available_gremlins=available_gremlins,
            identifier_source="llm_combined",
        )

    raw_questions = list(discovery_out.questions[:5])
    if not raw_questions and (not discovery_out.is_specific_enough or len(goal_text.split()) <= 6):
        raw_questions = _fallback_questions_if_empty(goal_text)
        discovery_out.is_specific_enough = False
        discovery_out.specificity_score = min(discovery_out.specificity_score, 35)
        if not discovery_out.readiness_summary:
            discovery_out.readiness_summary = "A few key details are needed before generating tailored options."

    questions = _normalize_questions(
        raw_questions,
        team_selection["members"],
        round_num=1,
    )

    # Ensure any default Gremlin asking an essential question is enabled if team cap allows.
    asking_slugs = {q["asked_by_slug"] for q in questions if q.get("priority") == "essential"}
    for member in team_selection["members"]:
        if member.get("slug") in asking_slugs and member.get("source") == "default":
            member["enabled"] = True

    validated_members, cap_notes = enforce_team_limits(team_selection["members"])
    team_selection["members"] = validated_members
    team_selection["guardrail_notes"] = list(team_selection.get("guardrail_notes", [])) + cap_notes

    specificity_assessment = {
        "is_specific_enough": discovery_out.is_specific_enough,
        "specificity_score": discovery_out.specificity_score,
        "missing_dimensions": discovery_out.missing_dimensions,
        "readiness_summary": discovery_out.readiness_summary,
        "domain_summary": discovery_out.domain_summary,
        "current_round": 1,
    }

    return {
        "context_questions": questions,
        "specificity_assessment": specificity_assessment,
        "inferred_needs": discovery_out.inferred_needs,
        "assumptions": discovery_out.assumptions,
        "domain_summary": discovery_out.domain_summary,
        "team_selection": team_selection,
    }


async def run_follow_up_questioning(
    *,
    goal_text: str,
    existing_questions: list[dict[str, Any]],
    context_answers: dict[str, Any],
    assumptions: list[str],
    inferred_needs: list[str],
    team_members: list[dict[str, Any]],
    target_gremlin_slugs: list[str] | None,
    provider: GeminiProvider,
    model: str | None = None,
) -> dict[str, Any]:
    """Re-evaluate goal specificity with user's answers and let specific Gremlins ask follow-ups."""
    active_members = [m for m in team_members if m.get("enabled", True)]
    if target_gremlin_slugs:
        slug_set = {s.lower() for s in target_gremlin_slugs}
        questioning_members = [m for m in active_members if str(m.get("slug", "")).lower() in slug_set]
        if not questioning_members:
            questioning_members = [m for m in team_members if str(m.get("slug", "")).lower() in slug_set]
    else:
        questioning_members = active_members

    if not questioning_members:
        questioning_members = active_members or team_members

    next_round = max((int(q.get("round", 1)) for q in existing_questions), default=1) + 1
    roster_text = _format_team_roster_for_questioning(questioning_members)

    qa_lines = []
    for q in existing_questions:
        ans = str(context_answers.get(q.get("id", ""), "")).strip()
        qa_lines.append(
            f"- [{q.get('asked_by_name', 'Main Gremlin')}] ({q.get('id')}): {q.get('question')} "
            f"=> Answer: {ans if ans else '[Skipped / Unanswered]'}"
        )
    qa_block = "\n".join(qa_lines) or "No prior questions asked."
    assumptions_block = "\n".join(f"- {a}" for a in assumptions) or "None."

    target_note = (
        f"Focus ONLY on follow-up questions from: {', '.join(m['name'] for m in questioning_members)}."
        if target_gremlin_slugs
        else "Evaluate overall readiness across all active Gremlins."
    )

    followup_prompt = f"""You are running a Gremlin Back-Questioning (Follow-up) check.
Original User Goal:
\"\"\"{goal_text}\"\"\"

Prior Questions & User Answers:
{qa_block}

Current Working Assumptions:
{assumptions_block}

Gremlins Participating in This Check:
{roster_text}

Instructions:
1. {target_note}
2. Re-evaluate `is_specific_enough` and `specificity_score` (0-100) using BOTH the original goal and the answers provided so far.
3. Identify any `missing_dimensions` that remain unclear or too vague for strong analysis.
4. Generate 0 to 3 NEW follow-up questions (`follow_up_questions`) ONLY for remaining critical gaps, vague answers, or domains owned by the participating Gremlins that haven't been clarified yet.
   - Do NOT repeat questions that already have clear answers.
   - Each question MUST have `asked_by_slug` and `asked_by_name` matching a Gremlin from the participating list above, 2-4 `quick_picks`, `why_it_matters`, `priority` ('essential' or 'helpful'), and `round: {next_round}`.
   - If everything needed by these Gremlins is already clear, return an empty `follow_up_questions` list (`[]`) and set `is_specific_enough: true`.
5. Update `updated_assumptions` and `inferred_needs` based on the user's answers.
"""

    actor_label = (
        f"Gremlin Follow-up ({', '.join(m['name'] for m in questioning_members[:2])})"
        if target_gremlin_slugs
        else "Main Gremlin (Follow-up Readiness Check)"
    )

    out, _ = await provider.generate_structured(
        followup_prompt,
        FollowUpQuestioningLLMOutput,
        actor=actor_label,
        stage="context_discovery",
        model=model,
        system_instruction=(
            "You evaluate whether a user's answers make the goal specific enough and ask only "
            "targeted, non-duplicate follow-up questions from the right specialist Gremlins."
        ),
        max_tokens=600,
    )

    existing_ids = {q.get("id") for q in existing_questions if q.get("id")}
    new_questions = _normalize_questions(
        out.follow_up_questions[:4],
        questioning_members,
        round_num=next_round,
        existing_ids=existing_ids,
    )
    all_questions = list(existing_questions) + new_questions

    specificity_assessment = {
        "is_specific_enough": out.is_specific_enough,
        "specificity_score": out.specificity_score,
        "missing_dimensions": out.missing_dimensions,
        "readiness_summary": out.readiness_summary,
        "current_round": next_round,
    }

    return {
        "new_questions": new_questions,
        "all_questions": all_questions,
        "specificity_assessment": specificity_assessment,
        "updated_assumptions": out.updated_assumptions or assumptions,
        "inferred_needs": out.inferred_needs or inferred_needs,
    }


async def _run_gremlin_panel(
    *,
    active_gremlins: list[dict[str, Any]],
    goal_text: str,
    context_answers: dict[str, Any],
    assumptions: list[str],
    inferred_needs: list[str],
    provider: GeminiProvider,
    model: str | None = None,
) -> list[dict[str, Any]]:
    """Evaluate all active Gremlins in one low-latency structured panel call."""
    answers_block = (
        "\n".join(f"- {k}: {v}" for k, v in context_answers.items() if str(v).strip())
        or "None"
    )
    assumptions_block = ", ".join(assumptions[:4]) or "None"
    needs_block = ", ".join(inferred_needs[:4]) or "None"
    roster_block = "\n".join(
        f"- slug='{g['slug']}' | name='{g['name']}' | role={g['role']} "
        f"| traits={','.join(g.get('personality_traits') or [])} | criteria={','.join(g.get('focus_criteria') or [])}"
        + (f" | extra={g['extra_instructions']}" if g.get("extra_instructions") else "")
        for g in active_gremlins
    )

    panel_prompt = f"""Evaluate the user's goal independently from EACH specialist Gremlin's lens below.
Goal: \"\"\"{goal_text}\"\"\"
User Answers (MUST respect):
{answers_block}
Assumptions: {assumptions_block}
Inferred Needs: {needs_block}

Active Gremlins (return 1 entry in `results` for EACH Gremlin below, matching its exact `slug` and `name`):
{roster_block}

Rules:
- Keep every Gremlin strictly focused on the exact goal & User Answers.
- Each Gremlin gives: 1 short `summary` (max 18 words), 2 `key_findings` (max 12 words each), 1-2 `constraints_or_risks`, 1-2 `recommendations`.
- Possibility Gremlin MUST propose 3 genuinely distinct `proposed_approaches` matching the goal & answers.
"""

    panel_out, llm_meta = await provider.generate_structured(
        panel_prompt,
        MultiGremlinPanelOutput,
        actor="Gremlin Specialist Panel",
        stage="agent_execution",
        model=model,
        system_instruction="Produce concise, independent specialist Gremlin analyses in strict JSON.",
        max_tokens=1500,
    )

    by_slug = {item.slug.lower(): item for item in panel_out.results}
    results: list[dict[str, Any]] = []
    for cfg in active_gremlins:
        slug_l = str(cfg.get("slug", "")).lower()
        matched = by_slug.get(slug_l)
        if matched is None:
            matched = next(
                (item for item in panel_out.results if cfg["name"].lower() in item.name.lower()),
                None,
            )
        analysis_dict = (
            matched.analysis.model_dump()
            if matched is not None
            else {
                "summary": f"{cfg['name']} reviewed '{goal_text[:50]}' against {cfg['role'][:60]}.",
                "key_findings": ["Aligned with active user constraints"],
                "constraints_or_risks": ["Verify key assumptions before execution"],
                "recommendations": ["Follow top-ranked plan milestones"],
                "proposed_approaches": [],
                "assumptions_used": [],
                "criteria_emphasis": [],
                "confidence": 0.75,
            }
        )
        results.append(
            {
                "slug": cfg.get("slug", slug_l),
                "name": cfg["name"],
                "role": cfg["role"],
                "source": cfg.get("source", "default"),
                "personality_traits": cfg.get("personality_traits", []),
                "focus_criteria": cfg.get("focus_criteria", []),
                "provider": llm_meta.provider,
                "fallback_used": llm_meta.fallback_used,
                "model": llm_meta.model,
                "latency_ms": llm_meta.latency_ms,
                "usage": llm_meta.usage,
                "interaction_id": llm_meta.interaction_id,
                "analysis": analysis_dict,
            }
        )
    return results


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
    """Execute active specialist Gremlins, synthesize distinct plans, and rank via MCDA+TOPSIS."""
    validated_members, notes = enforce_team_limits(team_members)
    active_gremlins = [m for m in validated_members if m.get("enabled", True)]
    if not active_gremlins:
        raise ValueError("At least one valid specialist Gremlin must be enabled to run analysis.")

    # Wave 1: Use low-latency multi-Gremlin panel by default; opt-in parallel HTTP calls via env.
    parallel_mode = os.getenv("GREMLIN_PARALLEL_AGENTS", "false").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }
    if parallel_mode:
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
    else:
        agent_results = await _run_gremlin_panel(
            active_gremlins=active_gremlins,
            goal_text=goal_text,
            context_answers=context_answers,
            assumptions=assumptions,
            inferred_needs=inferred_needs,
            provider=provider,
            model=model,
        )

    # Wave 2: Main Gremlin synthesizes 3 concise, scannable candidate options grounded in specialist results.
    findings_digest = "\n".join(
        f"- {res['name']}: {res['analysis']['summary']} | "
        f"Key: {', '.join(res['analysis']['key_findings'][:2])} | "
        f"Risk: {', '.join(res['analysis']['constraints_or_risks'][:1])} | "
        f"Options: {', '.join(res['analysis'].get('proposed_approaches', [])[:3])}"
        for res in agent_results
    )

    answers_text = "\n".join(f"- {k}: {v}" for k, v in context_answers.items() if str(v).strip()) or "None"
    assumptions_text = ", ".join(assumptions[:4]) or "None"

    synthesis_prompt = f"""You are the Main Gremlin (Coordinator).
Synthesize the specialist findings into 3 distinct, scannable options (plan_a, plan_b, plan_c) strictly tailored to the user's goal and answers.

Goal: \"\"\"{goal_text}\"\"\"
User Answers (MUST BE RESPECTED):
{answers_text}
Assumptions: {assumptions_text}

Specialist Findings:
{findings_digest}

CRITICAL ACCURACY RULES:
1. STRICT TOPIC FIDELITY: Every option, step, and resource MUST match the exact goal and user answers (e.g., if user answered C++, ALL 3 plans and resources MUST be for C++ — NEVER suggest a different language or unrelated domain).
2. Set `goal_category`: 'travel' (ONLY if goal is a trip/vacation/destination), 'learning' (coding/skills/study), 'project', or 'general'.
3. Produce 3 genuinely distinct options (mark 1 creative alternative `is_non_obvious: true`).
4. If `goal_category` == 'travel':
   - Recommend 3 specific places/cities matching the user's departure location, budget, timeframe, and vibe.
   - `title` & `destination_or_focus`: 'Place, City/Country'.
   - `distance_or_effort`: If User Answers include a departure city/country, state approximate distance in km & travel time FROM THAT EXACT DEPARTURE CITY (e.g. '~600 km from Islamabad (~10 hr drive)'); ONLY write 'Depends on your departure city' if NO departure city was provided.
   - `timeline_verdict`: clear Yes/No + days verdict.
   - `search_query_place`: clean place name for photo lookup.
   - `people_feedback`: 2-3 concise traveler praise/caution points.
5. If `goal_category` is 'learning', 'project', or 'general':
   - `search_query_place`: MUST be empty string "".
   - `destination_or_focus`: specific track matching user's chosen topic/language.
   - `distance_or_effort`: weekly time effort.
   - `timeline_verdict`: clear Yes/No timeframe verdict.
   - `people_feedback`: 2 crisp learner/user takeaways.
   - `resource_queries`: 1-2 exact topic search terms matching user's chosen subject for books/articles.
   - `recommended_resources`: 1-2 real canonical https tutorials/docs/books for that exact subject.
6. Keep all text concise (1 line per field) and score honestly (0-10) across all 6 criteria.
"""

    synthesis_out, _ = await provider.generate_structured(
        synthesis_prompt,
        PlanSynthesisLLMOutput,
        actor="Main Gremlin (Plan Synthesis)",
        stage="plan_synthesis",
        model=model,
        system_instruction="Synthesize concise, strictly on-topic multi-option cards with realistic MCDA scores in strict JSON.",
        max_tokens=2400,
    )

    raw_plans = [p.model_dump() for p in synthesis_out.plans]
    raw_plans = await enrich_plans_live(
        raw_plans,
        goal_category=synthesis_out.goal_category,
        goal_text=goal_text,
        context_answers=context_answers,
    )
    weights = mcda_weights or dict(DEFAULT_MCDA_WEIGHTS)
    ranked_plans, ranking_meta = rank_plans_mcda(raw_plans, weights)
    ranking_meta["goal_category"] = synthesis_out.goal_category

    record_trace(
        stage="mcda_ranking",
        actor="MCDA + TOPSIS Engine",
        status="ok",
        details={
            "plan_count": len(ranked_plans),
            "goal_category": synthesis_out.goal_category,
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
    goal_category: str = "general",
) -> dict[str, Any]:
    """Build a crisp trackable roadmap with verified articles, books, or travel guides."""
    roadmap_prompt = f"""You are the Main Gremlin (Roadmap Builder).
Build a crisp, actionable roadmap for the chosen option.

Goal: \"\"\"{goal_text}\"\"\"
Chosen Option: {chosen_plan.get('title')} | {chosen_plan.get('estimated_duration')} | {chosen_plan.get('estimated_cost')}
Steps: {'; '.join(chosen_plan.get('approach_steps', []))}
Answers: {context_answers}
Assumptions: {assumptions[:4]}

Requirements:
- 5 to 8 concise tasks with phases, timeframes, dependencies ('t1'), needed_resources, and short expected_outcome.
- 3 to 4 short milestones.
- Include 2 to 4 real `recommended_resources` (articles, books, tutorials, or guides with working https URLs).
"""

    roadmap_out, _ = await provider.generate_structured(
        roadmap_prompt,
        RoadmapLLMOutput,
        actor="Main Gremlin (Roadmap Builder)",
        stage="roadmap",
        model=model,
        system_instruction="Produce concise, dependency-aware roadmaps with real resource links.",
        max_tokens=1800,
    )

    data = roadmap_out.model_dump()
    data = await enrich_roadmap_live(
        data,
        goal_text=goal_text,
        goal_category=goal_category,
        context_answers=context_answers,
    )
    for task in data["tasks"]:
        task["done"] = False
    return data
