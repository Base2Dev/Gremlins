"""Pydantic schemas for Gremlins, Identifier, Agent Outputs, MCDA Ranking, and Roadmaps."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

# ---------------------------------------------------------------------------
# Gremlin Configuration & Maker Schemas
# ---------------------------------------------------------------------------


class GremlinCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=60)
    role: str = Field(..., min_length=8, max_length=400)
    description: str = Field(default="", max_length=500)
    personality_traits: list[str] = Field(default_factory=lambda: ["analytical"], min_length=1, max_length=6)
    focus_criteria: list[str] = Field(default_factory=lambda: ["feasibility"], min_length=1, max_length=6)
    extra_instructions: str = Field(default="", max_length=600)
    is_active: bool = True


class GremlinUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=60)
    role: str | None = Field(default=None, min_length=8, max_length=400)
    description: str | None = Field(default=None, max_length=500)
    personality_traits: list[str] | None = Field(default=None, min_length=1, max_length=6)
    focus_criteria: list[str] | None = Field(default=None, min_length=1, max_length=6)
    extra_instructions: str | None = Field(default=None, max_length=600)
    is_active: bool | None = None


class GremlinTestRequest(BaseModel):
    sample_goal: str = Field(
        default="I want to learn Python, build a portfolio, and become internship-ready within three months.",
        min_length=5,
        max_length=1500,
    )
    model: str | None = None


# ---------------------------------------------------------------------------
# Gremlin Identifier & Intake Schemas (Proposal Section 6.1 & 6.3)
# ---------------------------------------------------------------------------


class DefaultGremlinFlags(BaseModel):
    wallet: bool = True
    timekeeper: bool = True
    possibility: bool = True
    risk: bool = True
    resource: bool = True
    strategist: bool = True


class IdentifiedNewGremlin(BaseModel):
    name: str = Field(description="Short Gremlin display name, e.g. 'Marketing Gremlin'")
    role: str = Field(description="Focused analytical responsibility for this goal")
    personality: list[str] = Field(description="1 to 3 tone/style traits")
    focus_criteria: list[str] = Field(description="1 to 3 evaluation criteria")
    extra_instructions: str = Field(default="", description="Specific rules for this Gremlin")


class IdentifierJSON(BaseModel):
    """Exact Section 6.3 Gremlin Identifier output structure."""

    default_gremlins: DefaultGremlinFlags
    new_gremlins: list[IdentifiedNewGremlin] = Field(default_factory=list)
    reasoning: str = Field(default="", description="Brief reason for this team composition")


class ContextQuestion(BaseModel):
    id: str = Field(description="Short snake_case key, e.g. 'weekly_hours'")
    question: str = Field(description="Short, clear follow-up question")
    quick_picks: list[str] = Field(
        default_factory=list,
        description="2 to 4 quick-pick answer choices",
    )
    why_it_matters: str = Field(default="", description="1-line explanation of impact on plans")


class IntakeDiscoveryLLMOutput(BaseModel):
    """Structured output returned by Main Gremlin during goal intake."""

    questions: list[ContextQuestion] = Field(
        default_factory=list,
        description="3 to 5 targeted follow-up questions with quick-pick answers",
    )
    inferred_needs: list[str] = Field(
        default_factory=list,
        description="Unstated needs inferred between the lines of the goal",
    )
    assumptions: list[str] = Field(
        default_factory=list,
        description="Explicit assumptions used if details are missing",
    )
    domain_summary: str = Field(default="", description="1-2 sentence summary of the goal context")


# ---------------------------------------------------------------------------
# Specialist Gremlin Execution & Plan Synthesis Schemas
# ---------------------------------------------------------------------------


class PlanCriterionScores(BaseModel):
    expected_results: float = Field(ge=0, le=10, description="0-10 score for expected outcome quality")
    time_fit: float = Field(ge=0, le=10, description="0-10 score for schedule/deadline fit")
    cost_efficiency: float = Field(ge=0, le=10, description="0-10 score for budget efficiency (10=very affordable)")
    feasibility: float = Field(ge=0, le=10, description="0-10 score for practical feasibility")
    resources_fit: float = Field(ge=0, le=10, description="0-10 score for resource/skill availability")
    risk_safety: float = Field(ge=0, le=10, description="0-10 score for low risk (10=safest)")


class GremlinAnalysisResult(BaseModel):
    """Structured output every Gremlin (default, dynamic, or user-defined) sends to the Coordinator."""

    summary: str = Field(description="2-3 sentence executive summary from this Gremlin's lens")
    key_findings: list[str] = Field(description="3 to 5 concrete analytical findings")
    constraints_or_risks: list[str] = Field(description="2 to 4 constraints, blockers, or risks")
    recommendations: list[str] = Field(description="2 to 4 actionable recommendations")
    proposed_approaches: list[str] = Field(
        default_factory=list,
        description="Distinct ways to achieve the goal (especially required for Possibility Gremlin)",
    )
    assumptions_used: list[str] = Field(default_factory=list)
    criteria_emphasis: dict[str, str] = Field(
        default_factory=dict,
        description="Notes on how this Gremlin judges plans against its focus criteria",
    )
    confidence: float = Field(ge=0.0, le=1.0, default=0.8)


class SynthesizedPlanLLM(BaseModel):
    id: str = Field(description="plan_a, plan_b, plan_c, etc.")
    title: str = Field(description="Clear plan title, e.g. 'Plan A: Intensive Self-Study & Portfolio'")
    tagline: str = Field(description="1-sentence summary of the approach")
    is_non_obvious: bool = Field(default=False, description="True if this is a less-obvious creative path")
    approach_steps: list[str] = Field(description="4 to 6 high-level strategic phases")
    estimated_duration: str = Field(description="e.g. '10-12 weeks at 12 hrs/week'")
    estimated_cost: str = Field(description="e.g. '$0 - $50 using free open resources'")
    pros: list[str] = Field(description="2 to 4 key advantages")
    cons: list[str] = Field(description="2 to 4 key trade-offs or risks")
    agent_citations: list[str] = Field(
        description="How specific Gremlins shaped or judged this plan"
    )
    scores: PlanCriterionScores
    rank_explanation: str = Field(description="Transparent reason for the plan's strengths and trade-offs")


class PlanSynthesisLLMOutput(BaseModel):
    plans: list[SynthesizedPlanLLM] = Field(min_length=3, max_length=4)
    coordinator_note: str = Field(default="", description="Coordinator synthesis overview")


# ---------------------------------------------------------------------------
# Roadmap Schemas (Proposal Section 7)
# ---------------------------------------------------------------------------


class RoadmapTaskLLM(BaseModel):
    id: str = Field(description="Unique task id like t1, t2")
    title: str
    phase: str
    timeframe: str = Field(description="e.g. 'Week 1-2'")
    description: str
    dependencies: list[str] = Field(default_factory=list, description="Task IDs that must finish first")
    needed_resources: list[str] = Field(default_factory=list)
    expected_outcome: str


class RoadmapLLMOutput(BaseModel):
    plan_title: str
    overview: str
    milestones: list[str] = Field(description="3 to 5 major milestones")
    tasks: list[RoadmapTaskLLM] = Field(min_length=5, max_length=12)


# ---------------------------------------------------------------------------
# API Request / Response Payloads
# ---------------------------------------------------------------------------


class SessionIntakeRequest(BaseModel):
    goal_text: str = Field(..., min_length=3, max_length=2000)
    model: str | None = None


class TeamMemberSelection(BaseModel):
    gremlin_id: str | None = None
    slug: str
    name: str
    role: str
    personality_traits: list[str] = Field(default_factory=lambda: ["analytical"])
    focus_criteria: list[str] = Field(default_factory=lambda: ["feasibility"])
    extra_instructions: str = ""
    source: Literal["default", "system_generated", "user"] = "default"
    enabled: bool = True
    save_to_library: bool = False


class SessionUpdateSetupRequest(BaseModel):
    context_answers: dict[str, Any] = Field(default_factory=dict)
    assumptions: list[str] = Field(default_factory=list)
    team: list[TeamMemberSelection] = Field(default_factory=list)


class MCDAWeightsRequest(BaseModel):
    expected_results: float = Field(default=0.25, ge=0.0, le=1.0)
    time_fit: float = Field(default=0.18, ge=0.0, le=1.0)
    cost_efficiency: float = Field(default=0.15, ge=0.0, le=1.0)
    feasibility: float = Field(default=0.18, ge=0.0, le=1.0)
    resources_fit: float = Field(default=0.12, ge=0.0, le=1.0)
    risk_safety: float = Field(default=0.12, ge=0.0, le=1.0)


class RoadmapGenerateRequest(BaseModel):
    plan_id: str


class TaskToggleRequest(BaseModel):
    done: bool
