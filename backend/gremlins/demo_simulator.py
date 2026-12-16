"""Optional deterministic offline simulator when GREMLIN_DEMO_MODE=true."""

from __future__ import annotations

import json
import re
from typing import Any, TypeVar

from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)


def _extract_goal(prompt: str) -> str:
    match = re.search(r'User [Gg]oal:\s*"""(.*?)"""', prompt, flags=re.S)
    if match:
        return match.group(1).strip()
    match = re.search(r'"""(.*?)"""', prompt, flags=re.S)
    if match:
        return match.group(1).strip()
    return prompt.strip()[:120]


def _extract_answers_text(prompt: str) -> str:
    match = re.search(
        r"User Answers.*?:\s*(.*?)\n(?:Current Working Assumptions|Assumptions):",
        prompt,
        flags=re.S,
    )
    if match:
        return match.group(1).strip()
    match2 = re.search(r"Prior Questions & User Answers:\s*(.*?)\n(?:Current Working Assumptions|Assumptions):", prompt, flags=re.S)
    if match2:
        return match2.group(1).strip()
    return ""


def simulate_structured_output(
    prompt: str,
    schema_cls: type[T],
    *,
    actor: str,
) -> tuple[T, str]:
    """Return a valid schema instance for offline demo mode (GREMLIN_DEMO_MODE=true)."""
    goal = _extract_goal(prompt)
    goal_l = goal.lower()
    answers_l = _extract_answers_text(prompt).lower()
    is_vacation = any(k in goal_l for k in ("vacation", "trip", "travel", "holiday", "tour"))
    is_food = any(k in goal_l for k in ("eat", "food", "meal", "lunch", "dinner", "breakfast", "snack", "hungry", "cook", "craving", "restaurant"))

    name = schema_cls.__name__
    data: dict[str, Any]

    if name == "IdentifierJSON":
        new_gremlins = []
        if is_vacation:
            new_gremlins.append(
                {
                    "name": "Itinerary Gremlin",
                    "role": "Designs realistic day-by-day travel pacing, transit routing, and local experiences.",
                    "personality": ["observant", "practical"],
                    "focus_criteria": ["pacing", "experience_quality"],
                    "extra_instructions": "Avoid overpacked schedules; group nearby sights.",
                }
            )
        data = {
            "default_gremlins": {
                "wallet": True,
                "timekeeper": True,
                "possibility": True,
                "risk": True,
                "resource": True,
                "strategist": True,
            },
            "new_gremlins": new_gremlins,
            "reasoning": (
                "Selected budget, schedule, options, risk, resource, and strategy Gremlins"
                + (" plus an Itinerary Gremlin for travel pacing." if is_vacation else ".")
            ),
        }
    elif name in ("IntakeDiscoveryLLMOutput", "IntakeWithTeamLLMOutput"):
        if is_vacation:
            data = {
                "is_specific_enough": False,
                "specificity_score": 22,
                "missing_dimensions": [
                    "total budget",
                    "travel timeframe & duration",
                    "travelers & departure city",
                    "trip style & destination preference",
                ],
                "readiness_summary": (
                    f"'{goal}' is too broad for tailored planning. Wallet, Timekeeper, Possibility, "
                    "and Resource Gremlins need a few key details first."
                ),
                "questions": [
                    {
                        "id": "trip_budget",
                        "question": "What is your approximate total budget for this vacation (including travel & stay)?",
                        "quick_picks": ["Under $800 (Budget)", "$800 - $2,000 (Mid-range)", "$2,000 - $5,000 (Comfort)", "$5,000+ (Luxury)"],
                        "why_it_matters": "Determines destination distance, flight class, and accommodation tier.",
                        "asked_by_slug": "wallet",
                        "asked_by_name": "Wallet Gremlin",
                        "priority": "essential",
                        "round": 1,
                    },
                    {
                        "id": "travel_timeframe",
                        "question": "When can you go, and how many days do you have for the trip?",
                        "quick_picks": ["Weekend (2-3 days)", "1 week (5-7 days)", "2 weeks (10-14 days)", "Flexible dates next 3 months"],
                        "why_it_matters": "Controls seasonal weather, peak-vs-shoulder pricing, and feasible destinations.",
                        "asked_by_slug": "timekeeper",
                        "asked_by_name": "Timekeeper Gremlin",
                        "priority": "essential",
                        "round": 1,
                    },
                    {
                        "id": "trip_vibe",
                        "question": "What kind of vacation experience do you want most?",
                        "quick_picks": ["Beach & Relaxation", "Mountains & Adventure", "City Culture & Food", "Mix of Nature & City"],
                        "why_it_matters": "Guides Possibility Gremlin toward genuinely distinct destination options.",
                        "asked_by_slug": "possibility",
                        "asked_by_name": "Possibility Gremlin",
                        "priority": "essential",
                        "round": 1,
                    },
                    {
                        "id": "travelers_and_origin",
                        "question": "Who is traveling and what city/country are you departing from?",
                        "quick_picks": ["Solo traveler", "Couple (2 adults)", "Family with kids", "Friend group (3-6)"],
                        "why_it_matters": "Affects passport/visa needs, transit logistics, and room/activity pricing.",
                        "asked_by_slug": "resource",
                        "asked_by_name": "Resource Gremlin",
                        "priority": "essential",
                        "round": 1,
                    },
                    {
                        "id": "travel_constraints",
                        "question": "Any visa limits, dietary needs, or pace preferences we must protect against?",
                        "quick_picks": ["Prefer visa-free / easy visa", "Halal / vegetarian food", "Relaxed pace (no rushed transit)", "No major constraints"],
                        "why_it_matters": "Prevents recommending destinations with slow visa lead times or poor fit.",
                        "asked_by_slug": "risk",
                        "asked_by_name": "Risk Gremlin",
                        "priority": "helpful",
                        "round": 1,
                    },
                ],
                "inferred_needs": [
                    "Clear cost breakdown (flights/transit, lodging, food, buffer)",
                    "Seasonal weather & visa lead-time check",
                    "Realistic daily pacing without burnout",
                ],
                "assumptions": [
                    "Mid-range budget unless specified otherwise",
                    "5-7 day trip duration with a 15% contingency buffer",
                    "Standard passport requiring visa-friendly or e-visa destinations",
                ],
                "domain_summary": "Vacation planning goal requiring budget, travel window, party details, and destination preferences.",
            }
        elif is_food:
            data = {
                "is_specific_enough": False,
                "specificity_score": 25,
                "missing_dimensions": ["meal size / craving", "home-cooked vs order/go out", "budget"],
                "readiness_summary": "A quick pick on meal size, cooking vs ordering out, and budget will tailor this right away.",
                "questions": [
                    {
                        "id": "meal_type",
                        "question": "Are you craving a full meal or something light like a snack?",
                        "quick_picks": ["Full filling meal", "Light snack / dessert", "Quick comfort food", "Healthy / light"],
                        "why_it_matters": "Narrows portion size, prep time, and dish styles.",
                        "asked_by_slug": "possibility",
                        "asked_by_name": "Possibility Gremlin",
                        "priority": "essential",
                        "round": 1,
                    },
                    {
                        "id": "dining_mode",
                        "question": "Do you want to cook at home, order delivery, or go out to eat?",
                        "quick_picks": ["Home cooked", "Order in (delivery)", "Go out to eat"],
                        "why_it_matters": "Decides whether to suggest recipes or real nearby spots.",
                        "asked_by_slug": "resource",
                        "asked_by_name": "Resource Gremlin",
                        "priority": "essential",
                        "round": 1,
                    },
                    {
                        "id": "meal_budget",
                        "question": "What budget are you aiming for?",
                        "quick_picks": ["Low-cost / budget", "Moderate", "Treat myself"],
                        "why_it_matters": "Filters dishes and nearby places to match your budget.",
                        "asked_by_slug": "wallet",
                        "asked_by_name": "Wallet Gremlin",
                        "priority": "essential",
                        "round": 1,
                    },
                ],
                "inferred_needs": ["Fast decision without scrolling menus forever", "Matches current appetite & budget"],
                "assumptions": ["Single serving unless noted", "Ready within 30-45 minutes"],
                "domain_summary": f"Meal & food decision for: {goal}",
            }
        else:
            data = {
                "is_specific_enough": False,
                "specificity_score": 30,
                "missing_dimensions": ["budget", "timeline & weekly hours", "current experience level"],
                "readiness_summary": "A few key constraints are missing; specialist Gremlins generated targeted questions.",
                "questions": [
                    {
                        "id": "budget_limit",
                        "question": "What budget are you comfortable spending on this goal?",
                        "quick_picks": ["$0 (Free only)", "Under $100", "$100 - $500", "Flexible"],
                        "why_it_matters": "Shapes whether plans use free tools or paid accelerators.",
                        "asked_by_slug": "wallet",
                        "asked_by_name": "Wallet Gremlin",
                        "priority": "essential",
                        "round": 1,
                    },
                    {
                        "id": "timeframe",
                        "question": "What is your target deadline and weekly time commitment?",
                        "quick_picks": ["4 weeks (5-8 hrs/wk)", "3 months (10 hrs/wk)", "6 months (6 hrs/wk)", "Flexible"],
                        "why_it_matters": "Determines feasible scope and pacing.",
                        "asked_by_slug": "timekeeper",
                        "asked_by_name": "Timekeeper Gremlin",
                        "priority": "essential",
                        "round": 1,
                    },
                    {
                        "id": "starting_point",
                        "question": "What is your current starting level or available resources?",
                        "quick_picks": ["Complete beginner", "Some basics", "Intermediate", "Experienced"],
                        "why_it_matters": "Avoids repeating basics or skipping prerequisites.",
                        "asked_by_slug": "resource",
                        "asked_by_name": "Resource Gremlin",
                        "priority": "essential",
                        "round": 1,
                    },
                ],
                "inferred_needs": ["Clear milestones", "Low-risk fallback path"],
                "assumptions": ["Moderate weekly effort (8 hrs/week)", "Low-cost resources preferred"],
                "domain_summary": f"Goal intake for: {goal}",
            }
        if name == "IntakeWithTeamLLMOutput":
            data["default_gremlins"] = {
                "wallet": is_vacation or is_food,
                "timekeeper": True,
                "possibility": True,
                "risk": False,
                "resource": True,
                "strategist": True,
            }
            data["new_gremlins"] = []
            data["team_reasoning"] = "Selected lean core Gremlins matching goal requirements."
    elif name == "FollowUpQuestioningLLMOutput":
        if is_food:
            if "home cooked" in answers_l or "home-cooked" in answers_l:
                fu_q = {
                    "id": "spice_and_time",
                    "question": "How much cooking time and spice level do you prefer?",
                    "quick_picks": ["Under 15 min, mild", "20-30 min, spicy", "One-pan minimal cleanup"],
                    "why_it_matters": "Picks recipes matching your stove time and taste.",
                    "asked_by_slug": "timekeeper",
                    "asked_by_name": "Timekeeper Gremlin",
                    "priority": "helpful",
                    "round": 2,
                }
            else:
                fu_q = {
                    "id": "craving_vibe",
                    "question": "Any specific cuisine or dietary craving right now?",
                    "quick_picks": ["Desi / BBQ / Biryani", "Burgers / Pizza / Fast food", "Cafe / Coffee & light bite", "Healthy / Grill"],
                    "why_it_matters": "Targets the exact kind of spots or delivery places near you.",
                    "asked_by_slug": "possibility",
                    "asked_by_name": "Possibility Gremlin",
                    "priority": "helpful",
                    "round": 2,
                }
            data = {
                "is_specific_enough": True,
                "specificity_score": 86,
                "missing_dimensions": [],
                "readiness_summary": "Got it — one quick taste preference will sharpen the final picks even more.",
                "follow_up_questions": [fu_q],
                "updated_assumptions": ["Food preferences refined via follow-up check"],
                "inferred_needs": ["Concrete dishes or nearby places matching exact taste"],
            }
        else:
            data = {
                "is_specific_enough": True,
                "specificity_score": 84,
                "missing_dimensions": [],
                "readiness_summary": (
                    "Great — your updated context gives the Gremlin team enough detail to produce "
                    "concrete, well-calibrated plans. One optional refinement question is available below."
                ),
                "follow_up_questions": [
                    {
                        "id": "backup_priority",
                        "question": "If costs or schedule tighten mid-way, which trade-off do you prefer?",
                        "quick_picks": ["Save money (trim extras)", "Save time (pay for convenience)", "Keep core quality, extend timeline"],
                        "why_it_matters": "Helps Strategist Gremlin weight fallback options accurately.",
                        "asked_by_slug": "strategist",
                        "asked_by_name": "Strategist Gremlin",
                        "priority": "helpful",
                        "round": 2,
                    }
                ],
                "updated_assumptions": ["User priorities confirmed via follow-up check"],
                "inferred_needs": ["Clear trade-off comparison across cost, speed, and risk"],
            }
    elif name == "MultiGremlinPanelOutput":
        results = []
        for slug, gname in (
            ("wallet", "Wallet Gremlin"),
            ("timekeeper", "Timekeeper Gremlin"),
            ("possibility", "Possibility Gremlin"),
            ("risk", "Risk Gremlin"),
            ("resource", "Resource Gremlin"),
            ("strategist", "Strategist Gremlin"),
        ):
            results.append(
                {
                    "slug": slug,
                    "name": gname,
                    "analysis": {
                        "summary": f"{gname} analyzed '{goal[:60]}' in offline demo mode.",
                        "key_findings": [
                            "Clear scope keeps budget and schedule predictable.",
                            "Staged milestones prevent overload.",
                        ],
                        "constraints_or_risks": ["Keep a 15% time/cost buffer."],
                        "recommendations": ["Start with the leanest proven path."],
                        "proposed_approaches": (
                            ["Option 1: Balanced Core", "Option 2: Budget Lean", "Option 3: Creative"]
                            if slug == "possibility"
                            else []
                        ),
                        "assumptions_used": [],
                        "criteria_emphasis": [],
                        "confidence": 0.82,
                    },
                }
            )
        data = {"results": results}
    elif name == "GremlinAnalysisResult":
        data = {
            "summary": f"{actor} analyzed '{goal[:70]}' in offline demo mode and identified practical constraints and levers.",
            "key_findings": [
                "Clear scope boundaries prevent budget and schedule creep.",
                "Breaking execution into weekly checkpoints improves completion likelihood.",
                "Keeping a 15% time and budget buffer reduces execution risk.",
            ],
            "constraints_or_risks": [
                "Over-optimistic timeline estimates without buffer",
                "Hidden ancillary expenses or prerequisite gaps",
            ],
            "recommendations": [
                "Lock key bookings or commitments early to reduce uncertainty.",
                "Compare low-cost and fast-track options side by side before committing.",
            ],
            "proposed_approaches": [
                "Lean & Low-Cost Path",
                "Balanced Value & Comfort Path",
                "Curated Off-Peak / Creative Path",
            ],
            "assumptions_used": ["Demo simulator working assumptions"],
            "criteria_emphasis": [f"Evaluated from {actor}'s specialist perspective."],
            "confidence": 0.82,
        }
    elif name == "PlanSynthesisLLMOutput":
        is_learning = any(k in goal_l for k in ("learn", "code", "coding", "python", "study", "skill"))
        if is_food:
            is_home = any(k in (goal_l + " " + answers_l) for k in ("home cooked", "home-cooked", "cook at home"))
            if is_home:
                data = {
                    "goal_category": "general",
                    "plans": [
                        {
                            "id": "plan_a",
                            "title": "15-Min Spiced Egg & Paratha Skillet",
                            "tagline": "Fast, filling comfort meal using staple kitchen ingredients.",
                            "destination_or_focus": "Home-Cooked Quick Meal",
                            "distance_or_effort": "15 min prep & cook",
                            "timeline_verdict": "Ready in ~15 minutes",
                            "is_non_obvious": False,
                            "approach_steps": ["Sauté onions, chilies & spices", "Scramble eggs with herbs", "Serve hot with crisp paratha or toast"],
                            "estimated_duration": "15 mins",
                            "estimated_cost": "Low ($1-$2 / pantry)",
                            "pros": ["Uses basic pantry items", "Minimal cleanup"],
                            "cons": ["Needs eggs on hand"],
                            "people_feedback": ["High protein and fast on busy evenings."],
                            "search_query_place": "",
                            "resource_queries": [],
                            "recommended_resources": [],
                            "agent_citations": ["Wallet Gremlin verified pantry-only cost", "Timekeeper Gremlin confirmed 15-min prep"],
                            "scores": {"expected_results": 8.9, "time_fit": 9.5, "cost_efficiency": 9.6, "feasibility": 9.4, "resources_fit": 9.2, "risk_safety": 9.2},
                            "rank_explanation": "Fastest and most budget-friendly home-cooked option.",
                        },
                        {
                            "id": "plan_b",
                            "title": "Garlic Chicken Rice Bowl",
                            "tagline": "Balanced protein & carb bowl customizable with whatever veggies you have.",
                            "destination_or_focus": "Balanced Home Dinner",
                            "distance_or_effort": "25-30 min cook",
                            "timeline_verdict": "Ready in ~30 minutes",
                            "is_non_obvious": False,
                            "approach_steps": ["Sear diced chicken with garlic & soy/spices", "Toss in leftover rice or quick-boil rice", "Top with sautéed veggies"],
                            "estimated_duration": "30 mins",
                            "estimated_cost": "Moderate ($3-$5)",
                            "pros": ["Filling full meal", "Great leftovers"],
                            "cons": ["Needs chicken or protein source"],
                            "people_feedback": ["Easy to adapt with frozen or fresh vegetables."],
                            "search_query_place": "",
                            "resource_queries": [],
                            "recommended_resources": [],
                            "agent_citations": ["Strategist Gremlin rated best nutrition balance"],
                            "scores": {"expected_results": 9.1, "time_fit": 8.4, "cost_efficiency": 8.5, "feasibility": 8.7, "resources_fit": 8.3, "risk_safety": 9.0},
                            "rank_explanation": "Best full-meal satisfaction at home.",
                        },
                        {
                            "id": "plan_c",
                            "title": "Crispy Chickpea & Yogurt Chaat Bowl",
                            "tagline": "No-fuss tangy bowl with pantry chickpeas, yogurt, and crunchy toppings.",
                            "destination_or_focus": "Creative Pantry Bowl",
                            "distance_or_effort": "10-15 min",
                            "timeline_verdict": "Ready in ~12 minutes",
                            "is_non_obvious": True,
                            "approach_steps": ["Pan-toast chickpeas with cumin & chili", "Whisk spiced yogurt", "Top with onion, lemon & herbs"],
                            "estimated_duration": "12 mins",
                            "estimated_cost": "Very Low ($1-$2)",
                            "pros": ["No meat required", "Bright flavor fast"],
                            "cons": ["Lighter than a heavy dinner"],
                            "people_feedback": ["Great refreshing option when you want flavor without heavy cooking."],
                            "search_query_place": "",
                            "resource_queries": [],
                            "recommended_resources": [],
                            "agent_citations": ["Possibility Gremlin suggested high-flavor pantry option"],
                            "scores": {"expected_results": 8.3, "time_fit": 9.4, "cost_efficiency": 9.5, "feasibility": 9.1, "resources_fit": 8.8, "risk_safety": 9.3},
                            "rank_explanation": "Creative, ultra-fast pantry pick.",
                        },
                    ],
                    "coordinator_note": "Home-cooked options matched to your kitchen setup.",
                }
            else:
                data = {
                    "goal_category": "local",
                    "plans": [
                        {
                            "id": "plan_a",
                            "title": "Local Grill & BBQ Spot Nearby",
                            "tagline": "Freshly grilled platters or tikka/wraps right in your neighborhood.",
                            "destination_or_focus": "Nearby Grill / BBQ",
                            "distance_or_effort": "Within ~1-2 km of your area",
                            "timeline_verdict": "Ready in ~25-35 min",
                            "is_non_obvious": False,
                            "approach_steps": ["Check nearby verified OpenStreetMap spots", "Pick grill platter or wrap combo", "Order or walk/drive over"],
                            "estimated_duration": "25-35 mins",
                            "estimated_cost": "Moderate",
                            "pros": ["Hot full meal", "Easy to share or customize"],
                            "cons": ["Peak dinner wait times"],
                            "people_feedback": ["Reliable local grill options close to your area."],
                            "search_query_place": "",
                            "resource_queries": [],
                            "recommended_resources": [],
                            "agent_citations": ["Resource Gremlin grounded against your area"],
                            "scores": {"expected_results": 9.0, "time_fit": 8.8, "cost_efficiency": 8.4, "feasibility": 9.1, "resources_fit": 9.0, "risk_safety": 8.8},
                            "rank_explanation": "Top local full-meal balance near you.",
                        },
                        {
                            "id": "plan_b",
                            "title": "Quick Burger / Fast-Food Joint",
                            "tagline": "Fastest hot meal or combo delivery with predictable pricing.",
                            "destination_or_focus": "Nearby Fast Food",
                            "distance_or_effort": "Within ~1-3 km of your area",
                            "timeline_verdict": "Ready in ~15-25 min",
                            "is_non_obvious": False,
                            "approach_steps": ["Pick closest burger or sandwich spot", "Order value combo", "Enjoy quick pickup or delivery"],
                            "estimated_duration": "20 mins",
                            "estimated_cost": "Budget-friendly",
                            "pros": ["Fastest turnaround", "Clear combo pricing"],
                            "cons": ["Heavier / less fresh than grill"],
                            "people_feedback": ["Best when you want zero wait."],
                            "search_query_place": "",
                            "resource_queries": [],
                            "recommended_resources": [],
                            "agent_citations": ["Timekeeper Gremlin picked fastest turnaround"],
                            "scores": {"expected_results": 8.1, "time_fit": 9.5, "cost_efficiency": 8.9, "feasibility": 9.3, "resources_fit": 9.1, "risk_safety": 8.5},
                            "rank_explanation": "Fastest and easiest local option.",
                        },
                        {
                            "id": "plan_c",
                            "title": "Neighborhood Cafe & Bakery Bite",
                            "tagline": "Relaxed coffee, savory pastry, or panini at a nearby cafe.",
                            "destination_or_focus": "Nearby Cafe / Bakery",
                            "distance_or_effort": "Within ~1-2 km of your area",
                            "timeline_verdict": "Ready in ~15-20 min",
                            "is_non_obvious": True,
                            "approach_steps": ["Pick a nearby cafe on the map", "Pair a warm savory sandwich with tea/coffee", "Dine in or grab takeaway"],
                            "estimated_duration": "20 mins",
                            "estimated_cost": "Budget to Moderate",
                            "pros": ["Calm atmosphere", "Great for lighter appetite"],
                            "cons": ["Smaller portion for heavy hunger"],
                            "people_feedback": ["Great change of pace for a stress-free meal."],
                            "search_query_place": "",
                            "resource_queries": [],
                            "recommended_resources": [],
                            "agent_citations": ["Possibility Gremlin suggested a relaxed cafe option"],
                            "scores": {"expected_results": 8.4, "time_fit": 9.0, "cost_efficiency": 8.6, "feasibility": 9.0, "resources_fit": 8.9, "risk_safety": 9.1},
                            "rank_explanation": "Calm, cozy alternative right in your area.",
                        },
                    ],
                    "coordinator_note": "Local dining/delivery options grounded to your stated area.",
                }
        elif is_vacation:
            data = {
                "goal_category": "travel",
                "plans": [
                    {
                        "id": "plan_a",
                        "title": "Hunza Valley, Gilgit-Baltistan",
                        "tagline": "Scenic mountain valleys, forts, and turquoise lakes within budget.",
                        "destination_or_focus": "Hunza Valley, Gilgit-Baltistan",
                        "distance_or_effort": "~610 km from Islamabad (~11 hr drive / 1.5 hr flight)",
                        "timeline_verdict": "Yes — 5 days is enough to explore Karimabad, Attabad Lake & Passu.",
                        "is_non_obvious": False,
                        "approach_steps": ["Day 1: Fly/drive to Gilgit & Karimabad", "Day 2: Baltit & Altit Forts", "Day 3: Attabad Lake & Hussaini Bridge", "Day 4-5: Passu Cones & return"],
                        "estimated_duration": "5 days",
                        "estimated_cost": "$450 - $700",
                        "pros": ["High scenery-per-dollar", "Safe & welcoming locals"],
                        "cons": ["Mountain road weather delays"],
                        "people_feedback": [
                            "Travelers love the views around Eagle's Nest and calm mountain towns.",
                            "Watch out for Karakoram Highway landslides in peak monsoon; carry cash.",
                        ],
                        "search_query_place": "Hunza Valley",
                        "resource_queries": [],
                        "recommended_resources": [],
                        "agent_citations": ["Wallet Gremlin confirmed budget fit", "Timekeeper Gremlin verified 5-day route"],
                        "scores": {"expected_results": 9.1, "time_fit": 8.8, "cost_efficiency": 8.6, "feasibility": 8.7, "resources_fit": 8.5, "risk_safety": 8.2},
                        "rank_explanation": "Best balance of budget, scenery, and 5-day feasibility.",
                    },
                    {
                        "id": "plan_b",
                        "title": "Murree & Nathia Gali, Galyat",
                        "tagline": "Quick pine-forest escape with minimal transit time and lowest spend.",
                        "destination_or_focus": "Nathia Gali, Khyber Pakhtunkhwa",
                        "distance_or_effort": "~90 km from Islamabad (~2.5 hr drive)",
                        "timeline_verdict": "Yes — easily covered in 2 to 4 relaxed days.",
                        "is_non_obvious": False,
                        "approach_steps": ["Day 1: Drive to Nathia Gali", "Day 2: Pipeline Track & Mushkpuri hike", "Day 3: Ayubia & return"],
                        "estimated_duration": "3 days",
                        "estimated_cost": "$180 - $320",
                        "pros": ["Lowest travel cost", "Shortest drive"],
                        "cons": ["Weekend crowds in peak summer"],
                        "people_feedback": [
                            "Visitors praise the shaded Pipeline Track walk and cool pine air.",
                            "Book mid-week to avoid Mall Road traffic congestion.",
                        ],
                        "search_query_place": "Nathia Gali",
                        "resource_queries": [],
                        "recommended_resources": [],
                        "agent_citations": ["Wallet Gremlin flagged lowest transit cost"],
                        "scores": {"expected_results": 7.6, "time_fit": 9.5, "cost_efficiency": 9.4, "feasibility": 9.3, "resources_fit": 9.0, "risk_safety": 8.9},
                        "rank_explanation": "Wins on short distance and lowest budget.",
                    },
                    {
                        "id": "plan_c",
                        "title": "Istanbul, Turkey",
                        "tagline": "Rich history, Bosphorus views, and street food in one compact hub.",
                        "destination_or_focus": "Istanbul, Turkey",
                        "distance_or_effort": "~3,900 km (~5.5 hr direct flight)",
                        "timeline_verdict": "Yes — 5-6 days covers Old City, Kadikoy & Bosphorus well.",
                        "is_non_obvious": True,
                        "approach_steps": ["Day 1-2: Sultanahmet landmarks", "Day 3: Bosphorus ferry & Karakoy", "Day 4-5: Kadikoy food tour & bazaar"],
                        "estimated_duration": "5-6 days",
                        "estimated_cost": "$1,100 - $1,650",
                        "pros": ["Walkable transit", "World-class food & culture"],
                        "cons": ["Higher airfare & visa prep"],
                        "people_feedback": [
                            "Travelers rave about public ferries and Kadikoy food stalls.",
                            "Check museum pass prices ahead as major ticket fees rose recently.",
                        ],
                        "search_query_place": "Istanbul",
                        "resource_queries": [],
                        "recommended_resources": [],
                        "agent_citations": ["Possibility Gremlin added an international city option"],
                        "scores": {"expected_results": 9.0, "time_fit": 7.6, "cost_efficiency": 6.8, "feasibility": 7.9, "resources_fit": 7.7, "risk_safety": 8.4},
                        "rank_explanation": "Strong cultural upside if flight budget allows.",
                    },
                ],
                "coordinator_note": "Offline Demo Mode active — add API keys in backend/.env for live Gemini/OpenRouter/Groq synthesis.",
            }
        else:
            data = {
                "goal_category": "learning" if is_learning else "project",
                "plans": [
                    {
                        "id": "plan_a",
                        "title": "Plan A: Project-First Core Track",
                        "tagline": "Learn fundamentals quickly by building 3 small real projects.",
                        "destination_or_focus": "Hands-on Portfolio Track",
                        "distance_or_effort": "8 hrs/week",
                        "timeline_verdict": "Yes — achievable in 8-10 weeks at a steady pace.",
                        "is_non_obvious": False,
                        "approach_steps": ["Core syntax & tooling", "Build CLI tool", "Build API + mini UI", "Publish & review"],
                        "estimated_duration": "8-10 weeks",
                        "estimated_cost": "$0 (Free open resources)",
                        "pros": ["Strong practical portfolio", "Zero cost"],
                        "cons": ["Requires self-discipline"],
                        "people_feedback": [
                            "Learners report retaining 2x more when shipping mini-projects weekly.",
                            "Avoid tutorial hell by limiting passive videos to 30% of study time.",
                        ],
                        "search_query_place": "",
                        "resource_queries": ["python programming", "learn coding"],
                        "recommended_resources": [
                            {
                                "title": "Official Python Tutorial",
                                "kind": "tutorial",
                                "url": "https://docs.python.org/3/tutorial/",
                                "note": "Concise official language walkthrough",
                            }
                        ],
                        "agent_citations": ["Wallet Gremlin kept cost $0", "Timekeeper Gremlin paced weekly sprints"],
                        "scores": {"expected_results": 9.0, "time_fit": 8.7, "cost_efficiency": 9.6, "feasibility": 8.8, "resources_fit": 8.9, "risk_safety": 8.6},
                        "rank_explanation": "Strongest portfolio return at zero cost.",
                    },
                    {
                        "id": "plan_b",
                        "title": "Plan B: Guided Structured Course Path",
                        "tagline": "Follow one vetted interactive syllabus with graded exercises.",
                        "destination_or_focus": "Structured Curriculum",
                        "distance_or_effort": "6 hrs/week",
                        "timeline_verdict": "Yes — fits busy schedules comfortably in 12 weeks.",
                        "is_non_obvious": False,
                        "approach_steps": ["Enroll in CS50P / freeCodeCamp", "Complete weekly problem sets", "Build capstone"],
                        "estimated_duration": "12 weeks",
                        "estimated_cost": "$0 - $50",
                        "pros": ["Clear weekly structure", "Zero guesswork"],
                        "cons": ["Slower to reach custom projects"],
                        "people_feedback": [
                            "Beginners appreciate clear checkpoints and automated problem feedback.",
                        ],
                        "search_query_place": "",
                        "resource_queries": ["python cs50"],
                        "recommended_resources": [
                            {
                                "title": "Harvard CS50P (Python)",
                                "kind": "course",
                                "url": "https://cs50.harvard.edu/python/",
                                "note": "Free lecture + problem sets",
                            }
                        ],
                        "agent_citations": ["Risk Gremlin reduced dropout risk with structure"],
                        "scores": {"expected_results": 8.2, "time_fit": 9.0, "cost_efficiency": 9.0, "feasibility": 9.2, "resources_fit": 9.0, "risk_safety": 9.1},
                        "rank_explanation": "Lowest friction for complete beginners.",
                    },
                    {
                        "id": "plan_c",
                        "title": "Plan C: Open-Source & Pair-Sprint Path",
                        "tagline": "Learn through code reading, documentation fixes, and peer review.",
                        "destination_or_focus": "Real Codebase Immersion",
                        "distance_or_effort": "10 hrs/week",
                        "timeline_verdict": "Tight — best if you already know basic syntax.",
                        "is_non_obvious": True,
                        "approach_steps": ["Pick beginner-friendly repo", "Fix 2 small issues", "Write tests & docs"],
                        "estimated_duration": "8 weeks",
                        "estimated_cost": "$0",
                        "pros": ["Real Git workflow experience", "Stands out to recruiters"],
                        "cons": ["Steeper initial learning curve"],
                        "people_feedback": [
                            "Contributors highlight fast growth once past the first PR.",
                        ],
                        "search_query_place": "",
                        "resource_queries": ["open source guide"],
                        "recommended_resources": [],
                        "agent_citations": ["Possibility Gremlin proposed non-obvious GitHub track"],
                        "scores": {"expected_results": 8.7, "time_fit": 7.4, "cost_efficiency": 9.5, "feasibility": 7.5, "resources_fit": 7.8, "risk_safety": 7.9},
                        "rank_explanation": "High differentiation if basics are already covered.",
                    },
                ],
                "coordinator_note": "Offline Demo Mode active — add API keys in backend/.env for live Gemini/OpenRouter/Groq synthesis.",
            }
    elif name == "RoadmapLLMOutput":
        data = {
            "plan_title": "Selected Action Roadmap",
            "overview": f"Crisp step-by-step execution roadmap for: {goal}",
            "milestones": ["Scope & budget locked", "Core setup complete", "First deliverable shipped"],
            "recommended_resources": [
                {
                    "title": "Official Python Tutorial",
                    "kind": "tutorial",
                    "url": "https://docs.python.org/3/tutorial/",
                    "note": "Core reference guide",
                }
            ],
            "tasks": [
                {"id": "t1", "title": "Confirm final budget & ceiling", "phase": "Phase 1: Prep", "timeframe": "Day 1", "description": "Set hard cap and 15% buffer.", "dependencies": [], "needed_resources": ["Budget tracker"], "expected_outcome": "Locked target"},
                {"id": "t2", "title": "Lock dates & key schedule", "phase": "Phase 1: Prep", "timeframe": "Day 2", "description": "Confirm calendar availability.", "dependencies": ["t1"], "needed_resources": ["Calendar"], "expected_outcome": "Confirmed timeframe"},
                {"id": "t3", "title": "Verify prerequisites & tools", "phase": "Phase 2: Setup", "timeframe": "Day 3-4", "description": "Check documents, tools, or environment.", "dependencies": ["t2"], "needed_resources": ["Checklist"], "expected_outcome": "Zero blockers"},
                {"id": "t4", "title": "Complete primary execution sprint", "phase": "Phase 2: Setup", "timeframe": "Day 5-7", "description": "Lock bookings or complete core build.", "dependencies": ["t3"], "needed_resources": ["Core guide"], "expected_outcome": "Core milestone hit"},
                {"id": "t5", "title": "Review & finalize checklist", "phase": "Phase 3: Finish", "timeframe": "Week 2", "description": "Run final checks and contingencies.", "dependencies": ["t4"], "needed_resources": ["Notes"], "expected_outcome": "Ready to go"},
            ],
        }
    else:
        raise RuntimeError(f"Unsupported demo schema: {name}")

    parsed = schema_cls.model_validate(data)
    return parsed, json.dumps(data)
